import { Cause, Clock, Data, Effect, Exit, Fiber, FiberMap, Scope, Semaphore } from 'effect'
import type * as SqlClient from 'effect/sql/SqlClient'
import type { AppSettings } from '../../../shared/contracts/app'
import type { Playlist, PlaylistRef, Rotation } from '../../../shared/contracts/playlist'
import type { ScreenItem } from '../../../shared/contracts/wallpaper'
import { databaseService, type Database } from '../database/database'
import { invalidationService } from '../invalidation'
import { WINDOW_SCREEN } from '../renderers/renderer'
import { playlistService } from '../playlists/playlist'
import { settingsService } from '../settings'
import {
  supervisorService,
  type ISupervisorService,
  type ScreenState,
  type SupervisorResults,
} from '../supervisor/supervisor'
import { folderExists } from '../../utils/host'
import type { IRotationService } from './rotation.interface'
import {
  changeRotation,
  deleteRotations,
  savedFolder,
  savedRotations,
  type RotationChange,
} from './rotation.sql'
import type {
  RotationCommand,
  RotationFailure,
  RotationResult,
  RotationState,
} from './rotation.types'
import {
  delayMs,
  planRecovery,
  playOrder,
  reorder,
  retryDelayMs,
  skip,
  rotationItem,
  showsSame,
  step,
  toRotation,
} from './rotation.utils'

/** What the rotation service works with, so tests can hand it fakes. */
export interface RotationDeps {
  supervisor: Pick<ISupervisorService, 'dispatch' | 'screens'>
  database: Pick<Database, 'run'>
  playlists: { getPlaylist(ref: PlaylistRef): Promise<Playlist | null> }
  settings(): Promise<AppSettings>
  /** Waits for the library to be scanned and saved, so an item whose folder moved, or has none yet, is found. */
  rescan(): Promise<void>
  folderExists(folder: string): Promise<boolean>
  /** For shuffles; tests pin it. */
  randomIndex?: (maxExclusive: number) => number
  /** True once the app is quitting, before the scope closes: then nothing more is written. */
  quitting?: () => boolean
  /** Tells the app a screen changed by itself: a switch was shown, or a rotation ended. */
  announce?: () => void
}

class RotationStoreError extends Data.TaggedError('RotationStoreError')<{ cause: unknown }> {}

// What a rotation's fiber does next
type Step =
  /** Wait for the saved deadline, then switch. */
  | { kind: 'wait'; state: RotationState }
  /** The deadline passed: save the next item as applying. */
  | { kind: 'switch'; state: RotationState }
  /** Show the saved item, then wait or retry; `by` is the way a failure streak walks. */
  | { kind: 'apply'; state: RotationState; by: Direction }
  /** A show failed: wait a little, then show the saved item. */
  | { kind: 'retry'; state: RotationState; by: Direction }

// Which way a rotation moves: forward on its own, or as the user asked
type Direction = 1 | -1

// The item a rotation shows next, with where it was found
type Resolved = { state: RotationState; item: ScreenItem; delay: number }

// How a show went for one screen
type Outcome = 'shown' | { reason: RotationFailure; message?: string }

type ShowResult = SupervisorResults['show']

const unique = (screens: readonly string[]) => [...new Set(screens)]

const call = <A>(f: () => Promise<A>) => Effect.promise(f)

const emptyResult = (): RotationResult => ({ changed: [], failed: [] })

/** How a `show` went for `screen`. */
const outcomeOf = (shown: ShowResult | null, screen: string): Outcome => {
  if (shown === null) return { reason: 'failed', message: 'The app is quitting' }
  const failure = shown.failed.find((failed) => failed.screens.includes(screen))
  if (failure) {
    const reason = failure.reason === 'missing-backend' ? 'missing-backend' : 'failed'
    return { reason, ...(failure.message && { message: failure.message }) }
  }
  return shown.shown.includes(screen) ? 'shown' : { reason: 'failed' }
}

/**
 * Builds the rotation service on `deps`. Its fibers live in the caller's
 * scope, which interrupts them when it closes; nothing is written after that.
 * See docs/adr/0006-playlist-rotation-on-effect-fibers.md.
 *
 * One fiber per rotating screen, in a `FiberMap`, waits with `Effect.sleep`
 * until the deadline saved in `playlist_rotations`. Every write raises the
 * row's revision; scheduled work writes only while the row still has the
 * revision it was scheduled under, and a command replaces the screen's fiber,
 * which interrupts its wait at once. Commands run one at a time. `rotations()`
 * mirrors the rows of the rotations that run.
 */
export const makeRotationService = (
  deps: RotationDeps,
): Effect.Effect<IRotationService, never, Scope.Scope> => {
  const db = <A, E>(program: Effect.Effect<A, E, SqlClient.SqlClient>) =>
    Effect.tryPromise({
      try: () => deps.database.run(program),
      catch: (cause) => new RotationStoreError({ cause }),
    })

  /** One `show` with each rotation on its own screen, as its own session. Null when the app is quitting. */
  const show = (resolved: readonly Resolved[]) =>
    Effect.tryPromise(() =>
      deps.supervisor.dispatch({
        kind: 'show',
        placements: resolved.map(({ state, item }) => ({
          screens: [state.screen],
          item,
          paused: state.phase === 'paused',
        })),
      }),
    ).pipe(Effect.orElseSucceed(() => null))

  /** Whether `screen` already shows `item` live and playing, options too, so switching to it needs no restart. */
  const alreadyShowing = (screen: string, item: ScreenItem) => {
    const shown = deps.supervisor.screens().get(screen)
    return shown?.live === true && !shown.paused && showsSame(shown.item, item)
  }

  const playlistOf = (state: Pick<RotationState, 'playlistId'>): Effect.Effect<Playlist | null> =>
    call(() => deps.playlists.getPlaylist({ id: state.playlistId }))

  /** The folder wallpaper `state`'s item plays from, when it is installed. */
  const locate = (id: RotationState['sequence'][number]) =>
    Effect.gen(function* () {
      const found = yield* db(savedFolder(id))
      if (!found || found.kind !== 'wallpaper-engine') return null
      return (yield* call(() => deps.folderExists(found.path))) ? found.path : null
    })

  return Effect.gen(function* () {
    const scope = yield* Effect.scope
    const fibers = yield* FiberMap.make<string>()
    const lock = yield* Semaphore.make(1)
    // Rotations that run, as their rows hold them
    const running = new Map<string, RotationState>()
    // Whether the launch restore has read the saved rows
    let recovered = false
    let shut = false
    const closed = () => shut || deps.quitting?.() === true
    // Added after the fiber map, so it runs first when the scope closes
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        shut = true
      }),
    )

    // ── Rows ───────────────────────────────────────────────────────────

    /** Writes `screen`'s row and keeps `running` in step. `stale` when `expected` no longer matches. */
    const commit = (
      screen: string,
      change: (current: RotationState | undefined) => RotationChange,
      expected?: number,
    ): Effect.Effect<RotationState | 'stale' | undefined, RotationStoreError> =>
      Effect.gen(function* () {
        if (closed()) return 'stale' as const
        const now = yield* Clock.currentTimeMillis
        const saved = yield* db(changeRotation(screen, change, now, expected))
        if (saved === 'stale') return saved
        if (saved === undefined) running.delete(screen)
        else running.set(screen, saved)
        return saved
      })

    /** Ends the rotation on `screen`: its row goes, and the screen keeps what it shows. */
    const end = (screen: string) =>
      Effect.gen(function* () {
        if (running.delete(screen)) deps.announce?.()
        if (!closed()) yield* db(deleteRotations([screen]))
      })

    // ── Finding the item ───────────────────────────────────────────────

    /**
     * The item `state` shows. An item that is not installed is skipped, as a
     * failure: the next one is saved and tried, after one library scan in case
     * it moved. After a full cycle of failures the rotation ends. Fails with the
     * reason when there is nothing to show, or `stale` when the row moved on.
     */
    const resolve = (
      first: RotationState,
      by: Direction = 1,
    ): Effect.Effect<Resolved | RotationFailure | 'stale', RotationStoreError> =>
      Effect.gen(function* () {
        const playlist = yield* playlistOf(first)
        if (!playlist) {
          yield* end(first.screen)
          return 'no-playlist' as const
        }
        const settings = yield* call(() => deps.settings())
        const delay = delayMs(playlist.settings)
        let state = first
        let rescanned = false
        while (true) {
          const id = state.sequence[state.position]
          let folder = yield* locate(id)
          if (folder === null && !rescanned) {
            rescanned = true
            yield* call(() =>
              deps
                .rescan()
                .catch((error: unknown) => console.error('Scanning the library failed:', error)),
            )
            folder = yield* locate(id)
          }
          if (folder !== null) {
            const item = rotationItem(state.screen, id, folder, playlist, settings)
            return { state, item, delay } satisfies Resolved
          }

          const failures = state.failures + 1
          yield* Effect.logWarning(
            `Rotation on ${state.screen}: ${id} is not installed, skipping it`,
          )
          if (failures >= state.sequence.length) {
            yield* Effect.logWarning(
              `Rotation on ${state.screen}: no item of its playlist could be shown, so it ends`,
            )
            yield* end(state.screen)
            return 'nothing-playable' as const
          }
          const from = state
          const next = yield* commit(
            state.screen,
            () => ({
              ...from,
              ...skip(from, by),
              failures,
              phase: from.phase === 'paused' ? 'paused' : 'applying',
              dueAt: null,
              remainingMs: from.phase === 'paused' ? delay : null,
            }),
            from.revision,
          )
          if (next === 'stale' || next === undefined) return 'stale' as const
          state = next
        }
      })

    // ── Showing ────────────────────────────────────────────────────────

    /**
     * What follows a show of `state`'s item. Shown: an applying rotation starts
     * its wait, a waiting one waits for the rest, a paused one waits for resume.
     * A missing backend keeps the row for a later launch and stops running. Any
     * other failure counts, saves the next item and retries after a pause; a
     * full cycle of failures ends the rotation.
     */
    const settle = (
      state: RotationState,
      outcome: Outcome,
      delay: number,
      by: Direction = 1,
    ): Effect.Effect<Step | undefined, RotationStoreError> =>
      Effect.gen(function* () {
        if (outcome === 'shown') {
          if (state.phase === 'waiting') return { kind: 'wait', state } satisfies Step
          if (state.phase === 'paused') {
            if (state.failures > 0)
              yield* commit(state.screen, () => ({ ...state, failures: 0 }), state.revision)
            return undefined
          }
          deps.announce?.()
          const now = yield* Clock.currentTimeMillis
          const waiting = yield* commit(
            state.screen,
            () => ({
              ...state,
              phase: 'waiting',
              dueAt: now + delay,
              remainingMs: null,
              failures: 0,
            }),
            state.revision,
          )
          return waiting === 'stale' || waiting === undefined
            ? undefined
            : { kind: 'wait', state: waiting }
        }
        if (closed()) return undefined
        if (outcome.reason === 'missing-backend') {
          running.delete(state.screen)
          return undefined
        }

        const failures = state.failures + 1
        yield* Effect.logWarning(
          `Rotation on ${state.screen}: ${state.sequence[state.position]} did not start${outcome.message ? ` (${outcome.message})` : ''}`,
        )
        if (failures >= state.sequence.length) {
          yield* Effect.logWarning(
            `Rotation on ${state.screen}: no item of its playlist could be shown, so it ends`,
          )
          yield* end(state.screen)
          return undefined
        }
        const playlist = yield* playlistOf(state)
        if (!playlist) {
          yield* end(state.screen)
          return undefined
        }
        // The next try is saved with its time, so a restart waits for it too
        const now = yield* Clock.currentTimeMillis
        const next = yield* commit(
          state.screen,
          () => ({
            ...state,
            ...skip(state, by),
            failures,
            phase: state.phase === 'paused' ? 'paused' : 'applying',
            dueAt: state.phase === 'paused' ? null : now + retryDelayMs(failures),
          }),
          state.revision,
        )
        return next === 'stale' || next === undefined
          ? undefined
          : { kind: 'retry', state: next, by }
      })

    // ── The fiber ──────────────────────────────────────────────────────

    /** Runs one screen's rotation from `first` until its work turns stale, it ends, or a command replaces it. */
    const loop = (screen: string, first: Step): Effect.Effect<void> =>
      Effect.gen(function* () {
        let next: Step | undefined = first
        while (next) {
          const current: Step = next
          switch (current.kind) {
            case 'wait': {
              const now = yield* Clock.currentTimeMillis
              yield* Effect.sleep(Math.max(0, (current.state.dueAt ?? now) - now))
              next = { kind: 'switch', state: current.state }
              break
            }
            case 'switch': {
              const playlist: Playlist | null = yield* playlistOf(current.state)
              if (!playlist) {
                yield* end(screen)
                return
              }
              const switched: RotationState | 'stale' | undefined = yield* commit(
                screen,
                (row): RotationChange =>
                  row
                    ? {
                        ...row,
                        ...step(row, 1, playlist.settings.order, deps.randomIndex),
                        phase: 'applying',
                        dueAt: null,
                        remainingMs: null,
                      }
                    : 'keep',
                current.state.revision,
              )
              if (switched === 'stale' || switched === undefined) return
              next = { kind: 'apply', state: switched, by: 1 }
              break
            }
            case 'retry': {
              const now = yield* Clock.currentTimeMillis
              const due = current.state.dueAt ?? now + retryDelayMs(current.state.failures)
              yield* Effect.sleep(Math.max(0, due - now))
              next = { kind: 'apply', state: current.state, by: current.by }
              break
            }
            case 'apply': {
              const resolved: Resolved | RotationFailure | 'stale' = yield* resolve(
                current.state,
                current.by,
              )
              if (typeof resolved === 'string') return
              const outcome: Outcome = alreadyShowing(screen, resolved.item)
                ? 'shown'
                : outcomeOf(yield* show([resolved]), screen)
              next = yield* settle(resolved.state, outcome, resolved.delay, current.by)
              break
            }
          }
        }
      }).pipe(
        Effect.catchCause((cause) =>
          Cause.hasInterruptsOnly(cause)
            ? Effect.void
            : Effect.sync(() => {
                // The row stays for the next launch; this run no longer rotates the screen
                running.delete(screen)
                console.error(`Rotation on ${screen} stopped:`, Cause.pretty(cause))
              }),
        ),
      )

    const run = (screen: string, first: Step) =>
      FiberMap.run(fibers, screen, loop(screen, first)).pipe(Effect.asVoid)

    const stopFiber = (screen: string) => FiberMap.remove(fibers, screen)

    // ── Commands ───────────────────────────────────────────────────────

    /**
     * Shows each saved rotation in `states` in one `show`, then starts its
     * fiber. With `starting`, a missing backend undoes the start.
     */
    const apply = (
      states: readonly RotationState[],
      into: RotationResult,
      { starting = false, by = 1 }: { starting?: boolean; by?: Direction } = {},
    ) =>
      Effect.gen(function* () {
        const ready: Resolved[] = []
        for (const state of states) {
          const resolved = yield* resolve(state, by)
          if (typeof resolved !== 'string') ready.push(resolved)
          else if (resolved !== 'stale')
            into.failed.push({ screen: state.screen, reason: resolved })
        }
        if (ready.length === 0) return
        const shown = yield* show(ready)
        for (const resolved of ready) {
          const { screen } = resolved.state
          const outcome = outcomeOf(shown, screen)
          if (outcome === 'shown') into.changed.push(screen)
          else into.failed.push({ screen, ...outcome })
          if (starting && outcome !== 'shown' && outcome.reason === 'missing-backend') {
            yield* end(screen)
            continue
          }
          const next = yield* settle(resolved.state, outcome, resolved.delay, by)
          if (next) yield* run(screen, next)
        }
      })

    const start = (screens: readonly string[], playlistId: string) =>
      Effect.gen(function* () {
        const into = emptyResult()
        const targets = unique(screens)
        const playlist = yield* call(() => deps.playlists.getPlaylist({ id: playlistId }))
        const refused: RotationFailure | null = !playlist
          ? 'no-playlist'
          : playlist.items.length === 0
            ? 'empty-playlist'
            : null
        if (!playlist || refused) {
          into.failed.push(
            ...targets.map((screen) => ({ screen, reason: refused ?? ('no-playlist' as const) })),
          )
          return into
        }
        const states: RotationState[] = []
        for (const screen of targets) {
          yield* stopFiber(screen)
          const saved = yield* commit(screen, () => ({
            playlistId,
            sequence: playOrder(
              playlist.items,
              playlist.settings.order,
              undefined,
              deps.randomIndex,
            ),
            position: 0,
            phase: 'applying',
            dueAt: null,
            remainingMs: null,
            failures: 0,
          }))
          if (saved !== 'stale' && saved !== undefined) states.push(saved)
        }
        yield* apply(states, into, { starting: true })
        return into
      })

    /** The rotating screens among `screens`, or all; the rest go in `into.failed`. */
    const rotating = (screens: readonly string[] | undefined, into: RotationResult) => {
      const targets = screens ? unique(screens) : [...running.keys()]
      for (const screen of targets) {
        if (!running.has(screen)) into.failed.push({ screen, reason: 'not-rotating' })
      }
      return targets.filter((screen) => running.has(screen))
    }

    const move = (screens: readonly string[] | undefined, by: 1 | -1) =>
      Effect.gen(function* () {
        const into = emptyResult()
        const states: RotationState[] = []
        for (const screen of rotating(screens, into)) {
          const playlist = yield* playlistOf(running.get(screen)!)
          if (!playlist) {
            yield* stopFiber(screen)
            yield* end(screen)
            into.failed.push({ screen, reason: 'no-playlist' })
            continue
          }
          const delay = delayMs(playlist.settings)
          yield* stopFiber(screen)
          const saved = yield* commit(screen, (row) =>
            row
              ? {
                  ...row,
                  ...step(row, by, playlist.settings.order, deps.randomIndex),
                  phase: row.phase === 'paused' ? 'paused' : 'applying',
                  dueAt: null,
                  remainingMs: row.phase === 'paused' ? delay : null,
                  failures: 0,
                }
              : 'keep',
          )
          if (saved === 'stale' || saved === undefined) {
            into.failed.push({ screen, reason: 'not-rotating' })
            continue
          }
          states.push(saved)
        }
        yield* apply(states, into, { by })
        return into
      })

    const pause = (screens: readonly string[] | undefined) =>
      Effect.gen(function* () {
        const into = emptyResult()
        const unshown: Resolved[] = []
        const live: string[] = []
        for (const screen of rotating(screens, into)) {
          const before = running.get(screen)!
          if (before.phase === 'paused') continue
          const playlist = yield* playlistOf(before)
          const delay = playlist ? delayMs(playlist.settings) : 0
          yield* stopFiber(screen)
          const now = yield* Clock.currentTimeMillis
          const saved = yield* commit(screen, (row) =>
            row
              ? {
                  ...row,
                  phase: 'paused',
                  dueAt: null,
                  remainingMs:
                    row.phase === 'waiting' ? Math.max(0, (row.dueAt ?? now) - now) : delay,
                }
              : 'keep',
          )
          if (saved === 'stale' || saved === undefined) continue
          into.changed.push(screen)
          // Paused while its item was still being applied: show that item, paused
          if (before.phase === 'applying') {
            const resolved = yield* resolve(saved)
            if (typeof resolved !== 'string') unshown.push(resolved)
          } else live.push(screen)
        }
        if (live.length > 0) {
          yield* Effect.tryPromise(() =>
            deps.supervisor.dispatch({ kind: 'pause', screens: live }),
          ).pipe(Effect.ignore)
        }
        if (unshown.length > 0) yield* show(unshown)
        return into
      })

    const resume = (screens: readonly string[] | undefined) =>
      Effect.gen(function* () {
        const into = emptyResult()
        const resumed: RotationState[] = []
        for (const screen of rotating(screens, into)) {
          if (running.get(screen)!.phase !== 'paused') continue
          const now = yield* Clock.currentTimeMillis
          const saved = yield* commit(screen, (row) =>
            row
              ? {
                  ...row,
                  phase: 'waiting',
                  dueAt: now + (row.remainingMs ?? 0),
                  remainingMs: null,
                }
              : 'keep',
          )
          if (saved !== 'stale' && saved !== undefined) resumed.push(saved)
        }
        if (resumed.length === 0) return into
        const answer = yield* Effect.tryPromise(() =>
          deps.supervisor.dispatch({
            kind: 'resume',
            screens: resumed.map((state) => state.screen),
          }),
        ).pipe(Effect.orElseSucceed(() => null))
        const reshow: RotationState[] = []
        for (const state of resumed) {
          const shown = deps.supervisor.screens().get(state.screen)
          const playing =
            answer !== null &&
            !answer.failed.includes(state.screen) &&
            shown?.live === true &&
            shown.item.wallpaperId === state.sequence[state.position]
          if (!playing) {
            reshow.push(state)
            continue
          }
          into.changed.push(state.screen)
          yield* run(state.screen, { kind: 'wait', state })
        }
        // A screen whose backend is gone, or shows something else, is shown again
        yield* apply(reshow, into)
        return into
      })

    const stop = (screens: readonly string[] | undefined) =>
      Effect.gen(function* () {
        const into = emptyResult()
        const targets = screens ? unique(screens) : [...running.keys()]
        for (const screen of targets) yield* stopFiber(screen)
        if (!screens) yield* FiberMap.clear(fibers)
        const deleted = new Set(yield* db(deleteRotations(screens ? targets : undefined)))
        for (const screen of targets) {
          if (running.delete(screen)) deleted.add(screen)
        }
        into.changed.push(...deleted)
        if (screens) {
          for (const screen of targets) {
            if (!deleted.has(screen)) into.failed.push({ screen, reason: 'not-rotating' })
          }
        }
        return into
      })

    const reload = (playlistId: string) =>
      Effect.gen(function* () {
        const into = emptyResult()
        const targets = [...running.values()]
          .filter((state) => state.playlistId === playlistId)
          .map((state) => state.screen)
        if (targets.length === 0) return into
        const playlist = yield* call(() => deps.playlists.getPlaylist({ id: playlistId }))
        if (!playlist || playlist.items.length === 0) {
          for (const screen of targets) yield* stopFiber(screen)
          for (const screen of yield* db(deleteRotations(targets))) running.delete(screen)
          for (const screen of targets) running.delete(screen)
          into.changed.push(...targets)
          return into
        }
        const delay = delayMs(playlist.settings)
        const reshow: RotationState[] = []
        for (const screen of targets) {
          yield* stopFiber(screen)
          const now = yield* Clock.currentTimeMillis
          const decided = { kept: true }
          const saved = yield* commit(screen, (row) => {
            if (!row) return 'keep'
            const order = reorder(row, playlist.items, playlist.settings.order, deps.randomIndex)
            decided.kept = order.kept && row.phase !== 'applying'
            const { kept: _kept, ...placed } = order
            if (!decided.kept) {
              return {
                ...row,
                ...placed,
                phase: row.phase === 'paused' ? 'paused' : 'applying',
                dueAt: null,
                remainingMs: row.phase === 'paused' ? delay : null,
                failures: 0,
              }
            }
            return {
              ...row,
              ...placed,
              playlistId,
              dueAt: row.dueAt === null ? null : Math.min(row.dueAt, now + delay),
              remainingMs: row.remainingMs === null ? null : Math.min(row.remainingMs, delay),
            }
          })
          if (saved === 'stale' || saved === undefined) continue
          if (!decided.kept) reshow.push(saved)
          else {
            into.changed.push(screen)
            if (saved.phase === 'waiting') yield* run(screen, { kind: 'wait', state: saved })
          }
        }
        yield* apply(reshow, into)
        return into
      })

    /**
     * The first restore reads every saved rotation and plans it from its row
     * alone. A screen the supervisor saved with a playlist and no rotation, as
     * after the upgrade from `--playlist`, starts rotating on the item it shows.
     */
    const recover = (current: ReadonlyMap<string, { item: ScreenItem; paused: boolean }>) =>
      Effect.gen(function* () {
        const saved = yield* db(savedRotations)
        const now = yield* Clock.currentTimeMillis
        for (const [screen, state] of saved) {
          running.set(screen, state)
          if (planRecovery(state, now).kind !== 'switch-now') continue
          // Missed switches are not replayed: one step on from where it was
          const playlist = yield* playlistOf(state)
          if (!playlist) {
            yield* end(screen)
            continue
          }
          yield* commit(
            screen,
            (row) =>
              row
                ? {
                    ...row,
                    ...step(row, 1, playlist.settings.order, deps.randomIndex),
                    phase: 'applying',
                    dueAt: null,
                    remainingMs: null,
                  }
                : 'keep',
            state.revision,
          )
        }
        for (const [screen, { item, paused }] of current) {
          if (!item.playlistId || running.has(screen)) continue
          const playlist = yield* call(() => deps.playlists.getPlaylist({ id: item.playlistId! }))
          if (!playlist || playlist.items.length === 0) continue
          const sequence = playOrder(
            playlist.items,
            playlist.settings.order,
            item.wallpaperId,
            deps.randomIndex,
          )
          yield* commit(screen, () => ({
            playlistId: playlist.id,
            sequence,
            position: Math.max(0, sequence.indexOf(item.wallpaperId)),
            phase: paused ? 'paused' : 'applying',
            dueAt: null,
            remainingMs: paused ? delayMs(playlist.settings) : null,
            failures: 0,
          }))
        }
      }).pipe(
        Effect.catch((error) =>
          Effect.logError('Reading the saved rotations failed; playlists do not rotate', error),
        ),
      )

    /**
     * Brings `running` in step with the rows, for a restore after launch. Its
     * fibers were stopped first, but one could have saved a switch just before.
     */
    const refresh = Effect.gen(function* () {
      const saved = yield* db(savedRotations)
      for (const screen of Array.from(running.keys())) {
        const row = saved.get(screen)
        if (row) running.set(screen, row)
        else running.delete(screen)
      }
    }).pipe(
      Effect.catch((error) => Effect.logError('Reading the rotations for a reapply failed', error)),
    )

    const restore = (others: Extract<RotationCommand, { kind: 'restore' }>['others']) =>
      Effect.gen(function* () {
        // No scheduled switch runs while every screen is planned and shown again;
        // each rotation waits again from its row afterwards
        yield* FiberMap.clear(fibers)
        const into = emptyResult()
        const first = !recovered
        recovered = true
        const context = yield* Effect.context()
        const runInside = Effect.runPromiseWith(context)
        let placed: Resolved[] = []
        let retrying: RotationState[] = []

        const placements = (current: ReadonlyMap<string, ScreenState>) =>
          runInside(
            Effect.gen(function* () {
              if (first) yield* recover(current)
              else yield* refresh
              // Out of window mode the window is not placed again, so its rotation ends
              const { windowMode } = yield* call(() => deps.settings())
              if (!windowMode && running.has(WINDOW_SCREEN)) yield* end(WINDOW_SCREEN)
              placed = []
              retrying = []
              const now = yield* Clock.currentTimeMillis
              for (const state of Array.from(running.values())) {
                // A screen waiting out a retry shows nothing until it is due
                if (planRecovery(state, now).kind === 'retry-later') {
                  retrying.push(state)
                  continue
                }
                const resolved = yield* resolve(state).pipe(
                  Effect.catch((error) =>
                    Effect.as(
                      Effect.logError(`Restoring rotation on ${state.screen} failed`, error),
                      'stale' as const,
                    ),
                  ),
                )
                if (typeof resolved !== 'string') placed.push(resolved)
              }
              const ours = new Set(placed.map(({ state }) => state.screen))
              const rest = new Map([...current].filter(([screen]) => !ours.has(screen)))
              const elsewhere = yield* call(() => others(rest))
              return [
                ...elsewhere,
                ...placed.map(({ state, item }) => ({
                  screens: [state.screen],
                  item,
                  paused: state.phase === 'paused',
                })),
              ]
            }),
          )

        const shown = yield* Effect.tryPromise(() =>
          deps.supervisor.dispatch({ kind: 'show', replace: true, placements }),
        ).pipe(
          Effect.catch((error) =>
            Effect.as(Effect.logError('Restoring the screens failed', error.cause), null),
          ),
        )
        into.shown = shown ?? { shown: [], failed: [], pauseFailed: [] }

        for (const state of retrying) yield* run(state.screen, { kind: 'retry', state, by: 1 })
        for (const resolved of placed) {
          const { screen } = resolved.state
          const outcome = outcomeOf(shown, screen)
          if (outcome === 'shown') into.changed.push(screen)
          else into.failed.push({ screen, ...outcome })
          // Each placed rotation waits again from its row, which a skipped item can have moved on
          const next = yield* settle(resolved.state, outcome, resolved.delay)
          if (next) yield* run(screen, next)
        }
        return into
      })

    const wake = Effect.gen(function* () {
      const into = emptyResult()
      for (const state of running.values()) {
        if (state.phase !== 'waiting') continue
        yield* run(state.screen, { kind: 'wait', state })
        into.changed.push(state.screen)
      }
      return into
    })

    const handle = (command: RotationCommand) => {
      switch (command.kind) {
        case 'start':
          return start(command.screens, command.playlistId)
        case 'next':
          return move(command.screens, 1)
        case 'previous':
          return move(command.screens, -1)
        case 'pause':
          return pause(command.screens)
        case 'resume':
          return resume(command.screens)
        case 'stop':
          return stop(command.screens)
        case 'reload':
          return reload(command.playlistId)
        case 'restore':
          return restore(command.others)
        case 'wake':
          return wake
      }
      throw new Error('Unsupported rotation command', { cause: command satisfies never })
    }

    const perform = (command: RotationCommand): Effect.Effect<RotationResult> =>
      lock.withPermits(1)(
        handle(command).pipe(
          Effect.catchCause((cause) =>
            Effect.gen(function* () {
              if (Cause.hasInterruptsOnly(cause)) return yield* Effect.interrupt
              yield* Effect.logError(`Rotation command ${command.kind} failed`, Cause.pretty(cause))
              const screens = 'screens' in command && command.screens ? command.screens : []
              return {
                changed: [],
                failed: screens.map((screen) => ({
                  screen,
                  reason: 'failed' as const,
                  message: 'The playlist could not be saved',
                })),
              } satisfies RotationResult
            }),
          ),
        ),
      )

    // On a fiber of this service's scope, so a caller that goes away, as a window
    // reloading mid-request does, cannot stop a switch between saving and arming it
    const dispatch = (command: RotationCommand): Effect.Effect<RotationResult> =>
      perform(command).pipe(
        Effect.forkIn(scope, { startImmediately: true }),
        Effect.flatMap(Fiber.join),
      )

    const rotations = (): ReadonlyMap<string, Rotation> =>
      new Map([...running].map(([screen, state]) => [screen, toRotation(state)]))

    return { dispatch, rotations } satisfies IRotationService
  })
}

// ── The app's rotation service ─────────────────────────────────────────────

const appScope = Effect.runSync(Scope.make())
let appQuitting = false

/**
 * The app's rotation service, on the app's supervisor, database, playlists and
 * settings. Its fibers run until `closeRotation`.
 */
export const rotationService: IRotationService = Effect.runSync(
  Scope.provide(
    makeRotationService({
      supervisor: supervisorService,
      database: databaseService,
      playlists: playlistService,
      settings: () => settingsService.loadSettings(),
      // Loaded here: the wallpaper service imports this service
      rescan: async () => {
        const { wallpaperService } = await import('../wallpaper/wallpaper')
        await wallpaperService.catalog({ settled: true })
      },
      folderExists,
      quitting: () => appQuitting,
      announce: () => invalidationService.emit('wallpaper.applied'),
    }),
    appScope,
  ),
)

/** Interrupts every rotation's fiber, for app quit. Nothing is written after it; the rows stay for the next launch. */
export const closeRotation = (): Promise<void> => {
  appQuitting = true
  return Effect.runPromise(Scope.close(appScope, Exit.void))
}

export type { IRotationService } from './rotation.interface'
export type { RotationCommand, RotationResult } from './rotation.types'
