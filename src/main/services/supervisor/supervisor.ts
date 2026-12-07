import { WINDOW_SCREEN, type ScreenItem, type WallpaperKind } from '@wallpaperx/contracts/wallpaper'
import { Context, Effect, Layer } from 'effect'
import type * as SqlClient from 'effect/sql/SqlClient'
import { fromPromise } from '../../utils/effect'
import { DatabaseService } from '../database/database'
import { DisplayService } from '../display'
import { InvalidationService } from '../invalidation'
import type { RenderSession } from '@wallpaperx/contracts/renderer'
import { RendererService } from '../renderers/renderer'
import { SettingsService } from '../settings'
import type {
  Placements,
  ScreenState,
  ShowResult,
  SupervisorCommand,
  SupervisorResults,
} from '@wallpaperx/contracts/supervisor'
import type { ScreenEntry, Start } from './supervisor.types'
import {
  FALLBACK_SCREEN,
  QUITTING,
  chooseRenderer,
  distinctPlacements,
  keepsScreens,
  onScreens,
  pickRenderer,
  renderersFor,
  restartPlacements,
} from './supervisor.utils'
import { saveScreens, savedScreens } from './supervisor.sql'

/**
 * Tracks every session, remembers what each screen shows, and picks the
 * renderer for each item. Knows no backend: renderers start, stop and pause
 * them, and hand back sessions. It is what callers ask to change the screens:
 * it works out which screens a command means, from the connected screens and
 * window mode, and announces each change on the invalidation service.
 * Commands run one at a time through one queue,
 * so two callers never interleave on the same screen. Screens are saved in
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
     * Commands run one at a time, in order. Fails once the app is quitting.
     * A start refused because the app is quitting never forgets a screen.
     * When a backend dies by itself, its screens are forgotten and `wallpaper.stopped` is announced.
     */
    dispatch<K extends SupervisorCommand['kind']>(
      command: Extract<SupervisorCommand, { kind: K }>,
    ): Effect.Effect<SupervisorResults[K], Error>

    /**
     * What each screen shows right now. Answers at once. The screens saved by the
     * last run are read before the first command, so it is empty until then.
     */
    screens(): ReadonlyMap<string, ScreenState>

    /** Synchronous. Refuses new work, tells every renderer to stop, and keeps the saved screens for next launch. */
    shutdown(): void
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
      const run = <A, E>(program: Effect.Effect<A, E, SqlClient.SqlClient>): Promise<A> =>
        Effect.runPromise(database.run(program))

      const entries = new Map<string, ScreenEntry>()
      let queue: Promise<unknown> = Promise.resolve()
      let closed = false
      // Whether the saved screens have been read; the first command reads them
      let loaded = false
      // False once reading the saved screens failed, so a save cannot wipe what is there
      let remembers = true
      // The last save, which the next one waits for, so they land in order
      let saving: Promise<void> = Promise.resolve()

      // Each command's handler, so `dispatch` answers with that command's result
      const handlers: {
        [K in SupervisorCommand['kind']]: (
          command: Extract<SupervisorCommand, { kind: K }>,
        ) => Promise<SupervisorResults[K]>
      } = {
        show: ({ placements, replace }) => show(placements, replace ?? false),
        restart: ({ kinds }) => restart(kinds),
        stop: ({ screens }) => stop(screens),
        pause: ({ screens }) => setPaused(screens, true),
        resume: ({ screens }) => setPaused(screens, false),
      }

      function dispatch<K extends SupervisorCommand['kind']>(
        command: Extract<SupervisorCommand, { kind: K }>,
      ): Promise<SupervisorResults[K]> {
        const handle = handlers[command.kind]
        return enqueue(() => handle(command))
      }

      function snapshot(): ReadonlyMap<string, ScreenState> {
        return new Map(
          [...entries].map(([screen, { item, paused, session }]) => [
            screen,
            { item, paused, live: session !== undefined },
          ]),
        )
      }

      function shutdown(): void {
        closed = true
        for (const each of Object.values(renderer.renderers)) each.shutdown()
      }

      // ── Commands ───────────────────────────────────────────────────────────

      function enqueue<T>(task: () => Promise<T>): Promise<T> {
        if (closed) return Promise.reject(new Error(QUITTING))
        const result = queue.then(async () => {
          // A command queued before quit never runs
          if (closed) throw new Error(QUITTING)
          if (!loaded) await load()
          return task()
        })
        queue = result.catch(() => undefined)
        return result
      }

      async function show(placements: Placements, replace: boolean): Promise<ShowResult> {
        const asked = typeof placements === 'function' ? await placements(snapshot()) : placements
        const windowMode = await readWindowMode()
        const connected =
          !windowMode && asked.some((placement) => !placement.screens)
            ? await connectedScreens()
            : []
        const list = distinctPlacements(onScreens(asked, { windowMode, connected }))
        const placed = new Set(list.flatMap((placement) => placement.screens))
        const cleared = replace ? [...entries.keys()].filter((screen) => !placed.has(screen)) : []

        // A placed screen nothing was on is cleared with its new item, for a backend a crash left there
        const fallback = new Map(
          list.flatMap((placement) => placement.screens.map((screen) => [screen, placement.item])),
        )
        const rest = await release([...placed, ...cleared], fallback)

        const result: ShowResult = { shown: [], failed: [], pauseFailed: [] }
        for (const start of rest) await startOn(start, result)
        for (const placement of list) {
          if (await startOn(placement, result)) result.shown.push(...placement.screens)
        }
        // What a placement moved away from stays saved while the backend is missing or unusable, as the placement could not start
        const missing = result.failed.some((failed) => keepsScreens(failed.reason))
        if (!missing && !closed) for (const screen of cleared) entries.delete(screen)
        await save()
        invalidation.emit('wallpaper.applied')
        return result
      }

      async function restart(kinds?: readonly WallpaperKind[]): Promise<ShowResult> {
        const windowMode = await readWindowMode()
        const placements = async (current: ReadonlyMap<string, ScreenState>) =>
          restartPlacements(current, windowMode).filter(
            (placement) => !kinds || kinds.includes(placement.item.kind),
          )
        return show(placements, !kinds)
      }

      async function stop(screens?: string[]): Promise<SupervisorResults['stop']> {
        // In window mode one windowed backend stands in for the screens
        const named = screens && (await readWindowMode()) ? [...screens, WINDOW_SCREEN] : screens
        const stopped = known(named)
        const rest = await release(stopped)
        for (const screen of stopped) entries.delete(screen)
        // Restart failures only forget those screens, which the stop announces anyway
        const ignored: ShowResult = { shown: [], failed: [], pauseFailed: [] }
        for (const start of rest) await startOn(start, ignored)
        await save()
        invalidation.emit('wallpaper.stopped')
        return { stopped }
      }

      async function setPaused(
        screens: string[] | undefined,
        paused: boolean,
      ): Promise<SupervisorResults['pause']> {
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
          const reached = paused ? await session.pause?.() : await session.resume?.()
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
          await save()
          invalidation.emit(paused ? 'wallpaper.paused' : 'wallpaper.resumed')
        }
        return { changed, failed }
      }

      // ── Sessions ───────────────────────────────────────────────────────────

      /**
       * Free `screens`: stop the sessions that draw on them and clear, through
       * their renderer, the ones no session draws. Returns the starts that bring
       * back the rest of each stopped session, one per session, with its own item.
       * The screens keep their entries, no longer live.
       */
      async function release(
        screens: string[],
        fallback: ReadonlyMap<string, ScreenItem> = new Map(),
      ): Promise<Start[]> {
        const targets = new Set(screens)
        // Read before any session stops: only these may be cleared by command line
        const idle = screens.filter((screen) => !entries.get(screen)?.session)

        const sessions = new Set(screens.flatMap((screen) => entries.get(screen)?.session ?? []))
        const rest: Start[] = []
        for (const session of sessions) {
          const left = screensOf(session).filter((screen) => !targets.has(screen))
          await session.stop()
          for (const screen of screensOf(session)) delete entries.get(screen)?.session
          const first = left[0] && entries.get(left[0])
          if (first) rest.push({ screens: left, item: first.item })
        }

        for (const screen of idle) {
          const item = entries.get(screen)?.item ?? fallback.get(screen)
          if (!item) continue
          // Whichever renderer drew it, as the choice may have changed since
          for (const each of renderersFor(renderer.renderers, item.kind)) {
            await each.clear({ screens: [screen], item })
          }
        }
        return rest
      }

      /**
       * Start `item` on `screens` and record the sessions, pausing any whose
       * screens are marked paused. Records a failure in `result`, forgetting the
       * screens unless the backend is missing or the app is quitting. Returns
       * whether it started.
       */
      async function startOn(
        { screens, item, paused }: Start,
        result: ShowResult,
      ): Promise<boolean> {
        const choice = await chooseRenderer(renderer, item.kind)
        if (choice.fallback) console.warn(`[supervisor] ${choice.fallback}`)
        const picked = pickRenderer(renderer.renderers, item, choice.id)
        if (!picked) {
          result.failed.push({
            screens,
            reason: 'failed',
            message: 'No renderer can show this item',
          })
          for (const screen of screens) entries.delete(screen)
          return false
        }

        let sessions: RenderSession[] = []
        const started = await picked.start({
          screens,
          item,
          onExit: (lost) => lose(sessions, lost),
        })

        if (!started.ok) {
          result.failed.push({ screens, reason: started.reason, message: started.message })
          // A missing or unusable backend, or a quit, keeps what the screens showed, so the next start brings it back
          if (!keepsScreens(started.reason) && !closed) {
            for (const screen of screens) entries.delete(screen)
          }
          return false
        }

        sessions = started.sessions
        for (const session of sessions) {
          const marks = session.screens.map(
            (screen) => paused ?? entries.get(screen)?.paused ?? false,
          )
          for (const screen of session.screens) {
            entries.set(screen, { item, paused: false, session })
          }
          if (marks.some(Boolean)) await pauseNew(session, result)
        }
        return true
      }

      // Pause a session that just started on screens marked paused
      async function pauseNew(session: RenderSession, result: ShowResult): Promise<void> {
        const ok = (await session.pause?.()) ?? false
        if (!ok) result.pauseFailed.push(...session.screens)
        for (const screen of session.screens) {
          const entry = entries.get(screen)
          if (entry?.session === session) entry.paused = ok
        }
      }

      // A backend died by itself: forget the screens it still drew and announce it
      function lose(sessions: readonly RenderSession[], screens: readonly string[]): void {
        if (closed) return
        const lost = screens.filter((screen) => {
          const session = entries.get(screen)?.session
          return session !== undefined && sessions.includes(session)
        })
        if (lost.length === 0) return
        for (const screen of lost) entries.delete(screen)
        void save()
        invalidation.emit('wallpaper.stopped')
      }

      // Whether the app draws in one window instead of on the screens. Off when the settings cannot be read
      async function readWindowMode(): Promise<boolean> {
        try {
          return (await Effect.runPromise(settings.loadSettings)).windowMode
        } catch (error) {
          console.error('Reading the window mode setting failed:', error)
          return false
        }
      }

      // Every connected screen, by name
      async function connectedScreens(): Promise<string[]> {
        try {
          return (await Effect.runPromise(display.detectDisplays)).map(({ name }) => name)
        } catch {
          return [FALLBACK_SCREEN]
        }
      }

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
      async function load(): Promise<void> {
        loaded = true
        try {
          const saved = await run(savedScreens)
          for (const [screen, { item, paused }] of saved) entries.set(screen, { item, paused })
        } catch (error) {
          remembers = false
          console.error(
            'Reading the saved screens failed; screens are not remembered this run:',
            error,
          )
        }
      }

      // Saved screens must outlive a quit, so nothing is saved once it starts. A failed save is logged
      function save(): Promise<void> {
        if (closed || !remembers) return saving
        const screens = new Map(
          [...entries].map(([screen, { item, paused }]) => [screen, { item, paused }]),
        )
        saving = saving
          .then(() => run(saveScreens(screens, Date.now())))
          .then(
            () => undefined,
            (error: unknown) => console.error('Saving the screens failed:', error),
          )
        return saving
      }

      return SupervisorService.of({
        dispatch: (command) => fromPromise(() => dispatch(command)),
        screens: snapshot,
        shutdown,
      })
    }),
  )
}
