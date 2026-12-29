import { WINDOW_SCREEN, type ScreenItem } from '@wallpaperx/contracts/wallpaper'
import {
  Cause,
  Clock,
  Context,
  Deferred,
  Effect,
  Exit,
  Fiber,
  FiberSet,
  Layer,
  Queue,
  Result,
  Semaphore,
} from 'effect'
import { connectedScreens } from '../../utils/supervisor'
import { DatabaseService } from '../database/database'
import { DisplayService } from '../display'
import { InvalidationService } from '../invalidation'
import type { RenderSession } from '@wallpaperx/contracts/renderer'
import { RendererService } from '../renderers/renderer'
import { SettingsService } from '../settings'
import type {
  Placement,
  PlacementsFrom,
  ScreenState,
  ShowResult,
  SupervisorCommand,
  SupervisorResults,
} from '@wallpaperx/contracts/supervisor'
import type { SavedScreen, ScreenEntry, Start } from './supervisor.types'
import {
  SupervisorQuitting,
  chooseRenderer,
  distinctItems,
  distinctPlacements,
  keepsScreens,
  onScreens,
  pickRenderer,
  renderersFor,
  restartPlacements,
  startFailure,
} from './supervisor.utils'
import { saveScreens, savedScreens } from './supervisor.sql'

/**
 * Tracks every session, remembers what each screen shows, and picks the
 * renderer for each item. Knows no backend: renderers start, stop and pause
 * them, and hand back sessions. It is what callers ask to change the screens:
 * it works out which screens a command means, from the connected screens and
 * window mode, and announces each change on the invalidation service.
 * Commands run one at a time, each in a fiber of the supervisor's own that
 * holds its one permit, so two callers never interleave on the same screen. Screens are saved in
 * `screen_state` after every command, so the next launch can restore them,
 * and read back before the first command runs. When the database cannot be
 * read, screens still show but are not remembered across launches. See
 * docs/adr/0003-supervisor-takes-commands.md and
 * docs/adr/0005-sqlite-through-effect-sql.md.
 */
export class SupervisorService extends Context.Service<
  SupervisorService,
  {
    /**
     * Commands run one at a time, in order. Fails with `SupervisorQuitting`
     * once the app is quitting, as does a command the quit cut short; a
     * `restart` whose `instead` fails, fails with its error.
     * A start refused because the app is quitting never forgets a screen.
     * When a backend dies by itself, its screens are forgotten and `wallpaper.stopped` is announced.
     */
    dispatch<K extends SupervisorCommand['kind']>(
      command: Extract<SupervisorCommand, { kind: K }>,
    ): Effect.Effect<SupervisorResults[K], SupervisorQuitting | Error>

    /**
     * What each screen shows right now. Answers at once. The screens saved by the
     * last run are read before the first command, so it is empty until then.
     */
    screens(): ReadonlyMap<string, ScreenState>
  }
>()('wallpaperx/SupervisorService') {
  static readonly layer = Layer.effect(
    SupervisorService,
    Effect.gen(function* () {
      const database = yield* DatabaseService
      const display = yield* DisplayService
      const invalidation = yield* InvalidationService
      const renderer = yield* RendererService
      const settings = yield* SettingsService

      const entries = new Map<string, ScreenEntry>()
      let closed = false
      // Whether the saved screens have been read; the first command reads them
      let loaded = false
      // False once reading the saved screens failed, so a save cannot wipe what is there
      let remembers = true

      // One permit, so commands run one at a time, in the order they came
      const commandLock = yield* Semaphore.make(1)
      // Each command runs in a fiber of its own here: a caller that stops waiting
      // does not cut it short, and quitting interrupts them all
      const commands = yield* FiberSet.make()
      // Quitting, as the layer is released: refuses new work, tells every renderer
      // to stop before the commands are cut short, so none of them starts a backend
      // that outlives the app, interrupts the command running and those waiting,
      // and keeps the saved screens for next launch
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          closed = true
          for (const each of Object.values(renderer.renderers)) each.shutdown()
          for (const fiber of commands) fiber.interruptUnsafe()
        }),
      )
      // Saves waiting to be written, each with the screens as they were when it was asked for
      const saves = yield* Queue.unbounded<{
        screens: ReadonlyMap<string, SavedScreen>
        written: Deferred.Deferred<void>
      }>()

      // Each command's handler, so `dispatch` answers with that command's result
      const handlers: {
        [K in SupervisorCommand['kind']]: (
          command: Extract<SupervisorCommand, { kind: K }>,
        ) => Effect.Effect<SupervisorResults[K], Error>
      } = {
        show: ({ placements }) => show(() => Effect.succeed(placements)),
        restart: (command) => restart(command),
        stop: ({ screens }) => stop(screens),
        pause: ({ screens }) => setPaused(screens, true),
        resume: ({ screens }) => setPaused(screens, false),
      }

      function dispatch<K extends SupervisorCommand['kind']>(
        command: Extract<SupervisorCommand, { kind: K }>,
      ): Effect.Effect<SupervisorResults[K], SupervisorQuitting | Error> {
        const handle = handlers[command.kind]
        const run = commandLock.withPermit(
          Effect.suspend(() => {
            // A command queued before quit never runs
            if (closed) return Effect.fail(new SupervisorQuitting())
            return loaded ? handle(command) : Effect.andThen(load, handle(command))
          }),
        )
        return Effect.gen(function* () {
          if (closed) return yield* new SupervisorQuitting()
          const fiber = yield* FiberSet.run(commands, run)
          const exit = yield* Fiber.await(fiber)
          // Cut short by the quit
          if (Exit.hasInterrupts(exit)) return yield* new SupervisorQuitting()
          return yield* exit
        })
      }

      function snapshot(): ReadonlyMap<string, ScreenState> {
        return new Map(
          [...entries].map(([screen, { item, paused, session }]) => [
            screen,
            { item, paused, live: session !== undefined },
          ]),
        )
      }

      // ── Commands ───────────────────────────────────────────────────────────

      // With `replace`, a screen that is not placed is cleared and forgotten
      const show = Effect.fnUntraced(function* (
        placements: PlacementsFrom,
        replace = false,
      ): Effect.fn.Return<ShowResult, Error> {
        const asked = yield* placements(snapshot())
        const windowMode = yield* readWindowMode
        const connected =
          !windowMode && asked.some((placement) => !placement.screens)
            ? yield* connectedScreens(display)
            : []
        const list = distinctPlacements(onScreens(asked, { windowMode, connected }))
        const placed = new Set(list.flatMap((placement) => placement.screens))
        const cleared = replace ? [...entries.keys()].filter((screen) => !placed.has(screen)) : []
        const before = sessionsOn([...placed, ...cleared])

        // A placed screen with no session is cleared by its new item too, for a backend a crash left there
        const fallback = new Map(
          list.flatMap((placement) => placement.screens.map((screen) => [screen, placement.item])),
        )
        yield* clearIdle([...placed, ...cleared], fallback)

        const result: ShowResult = { shown: [], failed: [], pauseFailed: [] }
        // Screens that only lose their neighbours start again first: on X11 the backend started last
        // owns the desktop's background. `retire` handles those that cannot
        for (const session of before) {
          const rest = screensOf(session).filter(
            (screen) => !placed.has(screen) && !cleared.includes(screen),
          )
          const item = rest[0] && entries.get(rest[0])?.item
          if (item) yield* startOn({ screens: rest, item }, { ...result, failed: [] })
        }
        const started = yield* Effect.forEach(list, (placement) => startOn(placement, result), {
          concurrency: 'unbounded',
        })
        result.shown.push(...list.flatMap(({ screens }, index) => (started[index] ? screens : [])))
        // What a placement moved away from stays while the backend is missing or unusable, as the placement could not start
        const missing = result.failed.some((failed) => keepsScreens(failed.reason))
        if (!missing && !closed) for (const screen of cleared) entries.delete(screen)
        yield* retire(before, result)
        yield* save
        invalidation.emit('wallpaper.applied')
        return result
      })

      const restart = Effect.fnUntraced(function* ({
        kinds,
        wallpaperId,
        instead,
      }: Extract<SupervisorCommand, { kind: 'restart' }>) {
        const windowMode = yield* readWindowMode
        const placements: PlacementsFrom = (current) =>
          Effect.map(
            instead ? instead(current) : Effect.succeed<Placement[]>([]),
            // The later placement wins, so `instead` replaces what its screens showed
            (placed) =>
              [...restartPlacements(current, windowMode), ...placed].filter(
                ({ item }) =>
                  (!kinds || kinds.includes(item.kind)) &&
                  (!wallpaperId || item.wallpaperId === wallpaperId),
              ),
          )
        return yield* show(placements, !kinds && !wallpaperId)
      })

      const stop = Effect.fnUntraced(function* (
        screens?: string[],
      ): Effect.fn.Return<SupervisorResults['stop']> {
        // In window mode one windowed backend stands in for the screens
        const named = screens && (yield* readWindowMode) ? [...screens, WINDOW_SCREEN] : screens
        const stopped = known(named)
        const before = sessionsOn(stopped)
        yield* clearIdle(stopped)
        for (const screen of stopped) entries.delete(screen)
        // Restart failures only forget those screens, which the stop announces anyway
        yield* retire(before, { shown: [], failed: [], pauseFailed: [] })
        yield* save
        invalidation.emit('wallpaper.stopped')
        return { stopped }
      })

      const setPaused = Effect.fnUntraced(function* (
        screens: string[] | undefined,
        paused: boolean,
      ): Effect.fn.Return<SupervisorResults['pause']> {
        const changed: string[] = []
        const failed: string[] = []
        const targets = known(screens)

        // A session pauses as a whole, so screens sharing one flip together
        const bySession = new Map<RenderSession, string[]>()
        for (const screen of targets) {
          const entry = entries.get(screen)
          if (!entry?.session) {
            failed.push(screen)
            continue
          }
          if (entry.paused === paused) continue
          bySession.set(entry.session, [...(bySession.get(entry.session) ?? []), screen])
        }

        for (const [session, requested] of bySession) {
          const toggle = paused ? session.pause : session.resume
          const reached = toggle ? yield* toggle : false
          if (!reached) {
            failed.push(...requested)
            continue
          }
          for (const screen of session.screens) {
            const entry = entries.get(screen)
            if (entry?.session !== session || entry.paused === paused) continue
            entry.paused = paused
            changed.push(screen)
          }
        }
        if (changed.length > 0) {
          yield* save
          invalidation.emit(paused ? 'wallpaper.paused' : 'wallpaper.resumed')
        }
        return { changed, failed }
      })

      // ── Sessions ───────────────────────────────────────────────────────────

      /** The sessions drawing on `screens`, each once. */
      function sessionsOn(screens: readonly string[]): Set<RenderSession> {
        return new Set(screens.flatMap((screen) => entries.get(screen)?.session ?? []))
      }

      /**
       * Kill what an earlier run left on those of `screens` that no session draws,
       * through their renderer, by the item each saved and the one `fallback`
       * places there. Before anything starts there: a backend is found by its screen.
       */
      const clearIdle = Effect.fnUntraced(function* (
        screens: readonly string[],
        fallback: ReadonlyMap<string, ScreenItem> = new Map(),
      ) {
        for (const screen of screens) {
          if (entries.get(screen)?.session) continue
          // What the screen saved, and what is being placed: a crash after a start but
          // before its save leaves the second running, which the window finds only by it
          for (const item of distinctItems([entries.get(screen)?.item, fallback.get(screen)])) {
            // Whichever renderer drew it, as the choice may have changed since
            for (const each of renderersFor(renderer.renderers, item.kind)) {
              yield* each.clear({ screens: [screen], item })
            }
          }
        }
      })

      /**
       * Stop those of `sessions` that lost a screen to a newer session or to a
       * stop. A session draws all its screens or none, so the ones it has left
       * start again first, together, with its own item. When that fails they are
       * forgotten, or kept and not live while the backend is missing or unusable.
       */
      const retire = Effect.fnUntraced(function* (
        sessions: ReadonlySet<RenderSession>,
        result: ShowResult,
      ) {
        for (const session of sessions) {
          const left = screensOf(session)
          if (left.length === session.screens.length || closed) continue
          const item = left[0] && entries.get(left[0])?.item
          if (item && !(yield* startOn({ screens: left, item }, result))) {
            const keep = result.failed.some(
              ({ screens, reason }) => screens === left && keepsScreens(reason),
            )
            for (const screen of screensOf(session)) {
              if (keep) delete entries.get(screen)?.session
              else entries.delete(screen)
            }
          }
          yield* session.stop
        }
      })

      /**
       * Start `item` on `screens` and record the sessions, pausing any whose
       * screens are marked paused. The sessions those screens had keep running, for
       * `retire` to stop. Records a failure in `result`: a screen that still
       * plays something keeps it, and any other is forgotten unless the backend is
       * missing or the app is quitting. Returns whether it started.
       */
      const startOn = Effect.fnUntraced(function* (
        { screens, item, paused }: Start,
        result: ShowResult,
      ) {
        const forget = () => {
          for (const screen of screens) if (!entries.get(screen)?.session) entries.delete(screen)
        }
        const choice = yield* chooseRenderer(renderer, item.kind)
        if (choice.fallback) yield* Effect.logWarning(`[supervisor] ${choice.fallback}`)
        const picked = pickRenderer(renderer.renderers, item, choice.id)
        if (!picked) {
          result.failed.push({
            screens,
            reason: 'failed',
            message: 'No renderer can show this item',
          })
          forget()
          return false
        }

        let sessions: readonly RenderSession[] = []
        const started = yield* Effect.result(
          picked.start({ screens, item, onExit: (lost) => lose(sessions, lost) }),
        )

        if (Result.isFailure(started)) {
          result.failed.push(startFailure(screens, started.failure))
          // A missing or unusable backend, or a quit, keeps what the screens showed, so the next start brings it back
          if (!keepsScreens(started.failure.reason) && !closed) forget()
          return false
        }

        sessions = started.success
        for (const session of sessions) {
          const marks = session.screens.map(
            (screen) => paused ?? entries.get(screen)?.paused ?? false,
          )
          for (const screen of session.screens) {
            entries.set(screen, { item, paused: false, session })
          }
          if (marks.some(Boolean)) yield* pauseNew(session, result)
        }
        return true
      })

      // Pause a session that just started on screens marked paused
      const pauseNew = Effect.fnUntraced(function* (session: RenderSession, result: ShowResult) {
        const ok = session.pause ? yield* session.pause : false
        if (!ok) result.pauseFailed.push(...session.screens)
        for (const screen of session.screens) {
          const entry = entries.get(screen)
          if (entry?.session === session) entry.paused = ok
        }
      })

      // A backend died by itself: forget the screens it still drew and announce it
      function lose(sessions: readonly RenderSession[], screens: readonly string[]): void {
        if (closed) return
        const lost = screens.filter((screen) => {
          const session = entries.get(screen)?.session
          return session !== undefined && sessions.includes(session)
        })
        if (lost.length === 0) return
        for (const screen of lost) entries.delete(screen)
        queueSave()
        invalidation.emit('wallpaper.stopped')
      }

      // Whether the app draws in one window instead of on the screens. Off when the settings cannot be read
      const readWindowMode = settings.loadSettings.pipe(
        Effect.map(({ windowMode }) => windowMode),
        Effect.catchCause((cause) =>
          Effect.logError('Reading the window mode setting failed:', Cause.squash(cause)).pipe(
            Effect.as(false),
          ),
        ),
      )

      // The named screens the supervisor knows, each once; every screen when none are named
      function known(screens?: string[]): string[] {
        if (!screens) return [...entries.keys()]
        return [...new Set(screens)].filter((screen) => entries.has(screen))
      }

      // The screens `session` still draws; a screen a newer session took over is not its any more
      function screensOf(session: RenderSession): string[] {
        return session.screens.filter((screen) => entries.get(screen)?.session === session)
      }

      // ── Saved screens ──────────────────────────────────────────────────────

      /**
       * Read the screens the last run saved, before the first command. None is
       * live. When that fails, screens are not remembered this run: a save then
       * could replace what the next launch would restore.
       */
      const load = Effect.suspend(() => {
        loaded = true
        return database.run(savedScreens)
      }).pipe(
        Effect.map((saved) => {
          for (const [screen, { item, paused }] of saved) entries.set(screen, { item, paused })
        }),
        Effect.catchCause((cause) => {
          remembers = false
          return Effect.logError(
            'Reading the saved screens failed; screens are not remembered this run:',
            Cause.squash(cause),
          )
        }),
      )

      // One fiber writes the saves, one at a time in the order they were asked
      // for, so they land in order. A failed save is logged
      yield* Queue.take(saves).pipe(
        Effect.flatMap(({ screens, written }) =>
          Clock.currentTimeMillis.pipe(
            Effect.flatMap((at) => database.run(saveScreens(screens, at))),
            Effect.catchCause((cause) =>
              Effect.logError('Saving the screens failed:', Cause.squash(cause)),
            ),
            Effect.andThen(Deferred.succeed(written, undefined)),
          ),
        ),
        Effect.forever,
        Effect.forkScoped,
      )

      // Ask for the screens as they are now to be saved. Saved screens must outlive
      // a quit, so nothing is saved once it starts
      function queueSave(): Deferred.Deferred<void> | undefined {
        if (closed || !remembers) return undefined
        const written = Deferred.makeUnsafe<void>()
        const screens = new Map(
          [...entries].map(([screen, { item, paused }]) => [screen, { item, paused }]),
        )
        Queue.offerUnsafe(saves, { screens, written })
        return written
      }

      // `queueSave`, then wait until it is written
      const save = Effect.suspend(() => {
        const written = queueSave()
        return written ? Deferred.await(written) : Effect.void
      })

      return SupervisorService.of({
        dispatch,
        screens: snapshot,
      })
    }),
  )
}
