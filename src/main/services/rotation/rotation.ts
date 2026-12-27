import {
  Cause,
  Clock,
  Context,
  Effect,
  Fiber,
  FiberMap,
  Layer,
  Option,
  Result,
  Semaphore,
  Stream,
} from 'effect'
import type { Playlist, PlaylistHalf, Rotation } from '@wallpaperx/contracts/playlist'
import type { WallpaperKey } from '@wallpaperx/contracts/provider'
import type { PlacementsFrom, ScreenState } from '@wallpaperx/contracts/supervisor'
import { WINDOW_SCREEN } from '@wallpaperx/contracts/wallpaper'
import { DatabaseService } from '../database/database'
import { DisplayService } from '../display'
import { InvalidationService } from '../invalidation'
import { PlaylistService } from '../playlists/playlist'
import { ProviderService } from '../providers/provider'
import { SettingsService } from '../settings'
import { SupervisorService } from '../supervisor/supervisor'
import { SystemThemeService } from '../system-theme/system-theme'
import { fileExists } from '../../utils/host'
import { connectedScreens } from '../../utils/supervisor'
import { halfAt, nextChange } from '../../../shared/utils/day-night'
import {
  changeRotation,
  deleteRotations,
  savedRotations,
  type RotationChange,
} from './rotation.sql'
import type {
  Direction,
  Outcome,
  Resolved,
  RotationCommand,
  RotationResult,
  RotationState,
  Step,
} from './rotation.types'
import {
  DAY_MS,
  delayMs,
  emptyResult,
  hasTwoLists,
  isEmpty,
  listOf,
  moveOn,
  outcomeOf,
  placementOf,
  placeOf,
  planRecovery,
  playOrder,
  replan,
  retryDelayMs,
  skip,
  sleepUntil,
  toRotation,
  unsaved,
} from './rotation.utils'

/**
 * Runs each screen's playlist: saves the next switch, shows it through the
 * supervisor, waits until it is due, and picks up from the saved rows after a
 * restart. One fiber per rotating screen sleeps until the deadline saved in
 * `playlist_rotations`. Every write raises the row's revision; scheduled work
 * writes only while the row still has the revision it was scheduled under, and a
 * command replaces the screen's fiber, which ends its wait at once. The fibers
 * live in the layer's scope, so they stop with the app and the rows stay for the
 * next launch. A day and night playlist's wait also ends when its other list's time
 * comes: by the clock, the sun, or the desktop's theme. See docs/adr/0006-playlist-rotation-on-effect-fibers.md.
 */
export class RotationService extends Context.Service<
  RotationService,
  {
    /**
     * Commands run one at a time. Each saves its row before it shows anything,
     * and a user's command always wins over a scheduled switch. A command runs to
     * the end even when its caller is interrupted, as a window reloading
     * mid-request does. Never fails: a screen that could not be changed is in `failed`.
     */
    dispatch(command: RotationCommand): Effect.Effect<RotationResult>

    /** Every rotating screen, from memory. Empty until the launch `restore`. */
    rotations(): ReadonlyMap<string, Rotation>
  }
>()('wallpaperx/RotationService') {
  static readonly layer = Layer.effect(
    RotationService,
    Effect.gen(function* () {
      const database = yield* DatabaseService
      const display = yield* DisplayService
      const invalidation = yield* InvalidationService
      const playlists = yield* PlaylistService
      const provider = yield* ProviderService
      const settings = yield* SettingsService
      const supervisor = yield* SupervisorService
      const systemTheme = yield* SystemThemeService

      const scope = yield* Effect.scope
      const fibers = yield* FiberMap.make<string>()
      const lock = yield* Semaphore.make(1)
      // Rotations that run, as their rows hold them
      const running = new Map<string, RotationState>()
      // The playlist overrides each screen's wallpaper last started with
      const startedWith = new Map<string, string>()
      // Whether the launch restore has read the saved rows
      let recovered = false

      const announce = Effect.sync(() => invalidation.emit('wallpaper.applied'))
      const playlistOf = (state: Pick<RotationState, 'playlistId'>) =>
        playlists.getPlaylist({ id: state.playlistId })

      // ── Day and night ────────────────────────────────────────────────────

      /** The list `playlist` plays now. An empty one never gets its turn. */
      const halfOf = (playlist: Playlist): Effect.Effect<PlaylistHalf> =>
        Effect.gen(function* () {
          const { items, dayNight } = playlist
          if (!dayNight || !hasTwoLists(playlist)) return items.length > 0 ? 'day' : 'night'
          if (dayNight.source === 'theme') {
            const { scheme } = yield* systemTheme.getTheme
            return scheme === 'dark' ? 'night' : 'day'
          }
          return halfAt(dayNight, yield* placeOf(dayNight), yield* Clock.currentTimeMillis)
        })

      /** Waits until `playlist` no longer plays its list for `half`. */
      const untilTurn = (playlist: Playlist, half: PlaylistHalf): Effect.Effect<void> => {
        const { dayNight } = playlist
        if (!dayNight || !hasTwoLists(playlist)) return Effect.never
        if (dayNight.source === 'theme') {
          // Looked at once by itself, as it can have changed before this listened
          return Stream.succeed('settings.systemTheme').pipe(
            Stream.merge(invalidation.subscribe),
            Stream.filter((key) => key === 'settings.systemTheme'),
            Stream.mapEffect(() => halfOf(playlist)),
            Stream.filter((now) => now !== half),
            Stream.take(1),
            Stream.runDrain,
          )
        }
        return Effect.gen(function* () {
          while ((yield* halfOf(playlist)) === half) {
            const now = yield* Clock.currentTimeMillis
            yield* sleepUntil(nextChange(dayNight, yield* placeOf(dayNight), now) ?? now + DAY_MS)
          }
        })
      }

      // ── Rows ─────────────────────────────────────────────────────────────

      /**
       * Writes `screen`'s row and keeps `running` in step. Undefined when it has
       * none, or its revision is no longer `expected`: the caller's work is stale.
       */
      const commit = (
        screen: string,
        change: (current: RotationState | undefined) => RotationChange,
        expected?: number,
      ) =>
        Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis
          const saved = yield* database.run(changeRotation(screen, change, now, expected))
          if (saved === 'stale') return undefined
          if (saved === undefined) running.delete(screen)
          else running.set(screen, saved)
          return saved
        })

      /** Ends the rotation on `screen`: its row goes, and the screen keeps what it shows. */
      const end = (screen: string) =>
        Effect.gen(function* () {
          const ran = running.delete(screen)
          yield* database.run(deleteRotations([screen]))
          if (ran) yield* announce
        })

      // ── Finding the item ─────────────────────────────────────────────────

      /** Wallpaper `id` as a screen item, when it is on disk. */
      const locate = (id: WallpaperKey) =>
        Effect.gen(function* () {
          const [found] = yield* provider.findWallpapers([id])
          if (!found?.onDisk || found.folder === null) return null
          return (yield* fileExists(found.folder)) ? found : null
        })

      /**
       * The item `state` shows. An item that is not installed is skipped, as a
       * failure: the next one is saved and tried, after one library scan in case
       * it moved. After a full cycle of failures the rotation ends. Answers the
       * reason when there is nothing to show, or undefined when the row moved on.
       */
      const resolve = (first: RotationState, by: Direction = 1) =>
        Effect.gen(function* () {
          const playlist = yield* playlistOf(first)
          if (!playlist) {
            yield* end(first.screen)
            return 'no-playlist' as const
          }
          const delay = delayMs(playlist.settings)
          let state = first
          let rescanned = false
          while (true) {
            const id = state.sequence[state.position]
            let found = yield* locate(id)
            if (found === null && !rescanned) {
              rescanned = true
              yield* provider.readLibrary({ settled: true })
              found = yield* locate(id)
            }
            if (found !== null) {
              return {
                state,
                item: { kind: found.kind, wallpaperId: id, playlistId: playlist.id },
                delay,
                overrides: JSON.stringify(playlist.settings.overrides ?? {}),
              } satisfies Resolved
            }

            const failures = state.failures + 1
            yield* Effect.logWarning(
              `Rotation on ${state.screen}: ${id} is not installed, skipping it`,
            )
            if (failures >= state.sequence.length) {
              yield* endUnplayable(state, playlist)
              return 'nothing-playable' as const
            }
            const from = state
            const paused = from.phase === 'paused'
            const next = yield* commit(
              state.screen,
              () => ({
                ...from,
                ...skip(from, by),
                failures,
                phase: paused ? 'paused' : 'applying',
                dueAt: null,
                remainingMs: paused ? delay : null,
              }),
              from.revision,
            )
            if (!next) return undefined
            state = next
          }
        })

      /**
       * No item of the list `state` is on could be shown. The rotation ends, or with another list
       * to turn to, keeps what the screen shows and waits for that, trying again in a day.
       */
      const endUnplayable = (state: RotationState, playlist: Playlist | null) =>
        Effect.gen(function* () {
          const { screen, half } = state
          if (!playlist || !hasTwoLists(playlist)) {
            yield* Effect.logWarning(
              `Rotation on ${screen}: no item of its playlist could be shown, so it ends`,
            )
            yield* end(screen)
            return
          }
          yield* Effect.logWarning(
            `Rotation on ${screen}: no item of its ${half} list could be shown, so it waits for the other`,
          )
          const now = yield* Clock.currentTimeMillis
          const paused = state.phase === 'paused'
          yield* commit(
            screen,
            () => ({
              ...state,
              phase: paused ? 'paused' : 'waiting',
              dueAt: paused ? null : now + DAY_MS,
              remainingMs: paused ? DAY_MS : null,
              failures: 0,
            }),
            state.revision,
          )
          // It goes on naming what the screen shows, not what was tried
          yield* announce
        })

      /** The wait `endUnplayable` left `screen` with, if any. */
      const waitLeft = (screen: string): Step | undefined => {
        const state = running.get(screen)
        return state?.phase === 'waiting' ? { kind: 'wait', state } : undefined
      }

      /**
       * `waitLeft`, with a wallpaper on the screen meanwhile: when an item of this list was tried and
       * died, it had taken the place of the other list's, whose last item is shown again. Never
       * inside the supervisor's `restart`, which its `show` would wait for.
       */
      const waitOut = (screen: string) =>
        Effect.gen(function* () {
          const left = waitLeft(screen)
          if (!left?.state.parked || supervisor.screens().get(screen)?.live === true) return left
          const { state } = left
          const { sequence, position } = left.state.parked
          const id = sequence[Math.max(0, position)]
          const found = yield* locate(id)
          if (found) {
            const item = { kind: found.kind, wallpaperId: id, playlistId: state.playlistId }
            yield* show([{ state, item, delay: DAY_MS, overrides: '' }])
            yield* announce
          }
          return left
        })

      // ── Showing ──────────────────────────────────────────────────────────

      /** One `show` with each rotation on its own screen. Undefined when the app is quitting. */
      const show = (resolved: readonly Resolved[]) =>
        supervisor
          .dispatch({ kind: 'show', placements: resolved.map(placementOf) })
          .pipe(Effect.option, Effect.map(Option.getOrUndefined))

      /** Whether its screen already plays this item, so switching to it needs no restart. */
      const alreadyShowing = ({ state: { screen }, item, overrides }: Resolved) => {
        const shown = supervisor.screens().get(screen)
        return (
          shown?.live === true &&
          !shown.paused &&
          shown.item.wallpaperId === item.wallpaperId &&
          shown.item.playlistId === item.playlistId &&
          startedWith.get(screen) === overrides
        )
      }

      /**
       * What follows a show of `resolved`. Shown: an applying rotation starts its
       * wait, a waiting one waits for the rest, a paused one waits for resume. A
       * failure counts, saves the next item and retries after a pause. After a full
       * cycle of failures the rotation ends, or keeps its row for a later launch
       * when it is the backend that is missing or unusable.
       */
      const settle = ({ state, delay, overrides }: Resolved, outcome: Outcome, by: Direction = 1) =>
        Effect.gen(function* () {
          const { screen } = state
          const now = yield* Clock.currentTimeMillis
          if (outcome === 'shown') {
            startedWith.set(screen, overrides)
            if (state.phase === 'waiting') return { kind: 'wait', state } satisfies Step
            if (state.phase === 'paused') {
              if (state.failures > 0) {
                yield* commit(screen, () => ({ ...state, failures: 0 }), state.revision)
              }
              return undefined
            }
            const waiting = yield* commit(
              screen,
              () => ({
                ...state,
                phase: 'waiting',
                dueAt: now + delay,
                remainingMs: null,
                failures: 0,
              }),
              state.revision,
            )
            return waiting && ({ kind: 'wait', state: waiting } satisfies Step)
          }

          const failures = state.failures + 1
          yield* Effect.logWarning(
            `Rotation on ${screen}: ${state.sequence[state.position]} did not start${outcome.message ? ` (${outcome.message})` : ''}`,
          )
          if (failures >= state.sequence.length) {
            const playlist = yield* playlistOf(state)
            if (playlist && hasTwoLists(playlist)) {
              yield* endUnplayable(state, playlist)
              return yield* waitOut(screen)
            }
            if (outcome.reason === 'missing-backend' || outcome.reason === 'unusable-backend') {
              running.delete(screen)
              yield* announce
            } else yield* endUnplayable(state, playlist)
            return undefined
          }
          // The next try is saved with its time, so a restart waits for it too
          const paused = state.phase === 'paused'
          const next = yield* commit(
            screen,
            () => ({
              ...state,
              ...skip(state, by),
              failures,
              phase: paused ? 'paused' : 'applying',
              dueAt: paused ? null : now + retryDelayMs(failures),
            }),
            state.revision,
          )
          return next && ({ kind: 'retry', state: next, by } satisfies Step)
        })

      // ── The fiber ────────────────────────────────────────────────────────

      /** `current`, and the step after it; undefined when the rotation ended or its work is stale. */
      const advance = (screen: string, current: Step) =>
        Effect.gen(function* () {
          switch (current.kind) {
            case 'wait': {
              const playlist = yield* playlistOf(current.state)
              yield* Effect.race(
                sleepUntil(current.state.dueAt),
                playlist ? untilTurn(playlist, current.state.half) : Effect.never,
              )
              return { kind: 'switch', state: current.state } satisfies Step
            }
            case 'retry':
              yield* sleepUntil(current.state.dueAt)
              return { kind: 'apply', state: current.state, by: current.by } satisfies Step
            case 'switch': {
              const playlist = yield* playlistOf(current.state)
              if (!playlist) {
                yield* end(screen)
                return undefined
              }
              const half = yield* halfOf(playlist)
              const switched = yield* commit(
                screen,
                (row) => (row ? { ...row, ...moveOn(row, playlist, half), ...applying } : 'keep'),
                current.state.revision,
              )
              return switched && ({ kind: 'apply', state: switched, by: 1 } satisfies Step)
            }
            case 'apply': {
              const resolved = yield* resolve(current.state, current.by)
              if (typeof resolved === 'string') return yield* waitOut(screen)
              if (!resolved) return undefined
              if (alreadyShowing(resolved)) {
                yield* announce
                return yield* settle(resolved, 'shown', current.by)
              }
              const shown = yield* show([resolved])
              return shown && (yield* settle(resolved, outcomeOf(shown, screen), current.by))
            }
          }
          throw new Error('Unknown rotation step', { cause: current satisfies never })
        })

      /** Runs one screen's rotation from `first` until it ends or a command replaces it. */
      const run = (screen: string, first: Step) =>
        Effect.gen(function* () {
          let next: Step | undefined = first
          while (next) next = yield* advance(screen, next)
        }).pipe(
          Effect.catchCause((cause) => {
            if (Cause.hasInterruptsOnly(cause)) return Effect.interrupt
            // The row stays for the next launch; this run no longer rotates the screen
            running.delete(screen)
            return Effect.logError(`Rotation on ${screen} stopped:`, cause)
          }),
          (loop) => Effect.asVoid(FiberMap.run(fibers, screen, loop)),
        )

      const stopFiber = (screen: string) => FiberMap.remove(fibers, screen)

      // ── Commands ─────────────────────────────────────────────────────────

      // A row about to show its item from the start of its interval
      const applying = { phase: 'applying', dueAt: null, remainingMs: null, failures: 0 } as const

      // The same, on a screen that stays paused with a full interval left
      const moved = (row: RotationState, playlist: Playlist) =>
        row.phase === 'paused'
          ? { ...applying, phase: 'paused' as const, remainingMs: delayMs(playlist.settings) }
          : applying

      /**
       * Shows each saved rotation in `states` in one `show`, then starts its fiber.
       * With `starting`, a missing or unusable backend undoes the start, and the
       * user is told, whatever else the playlist holds.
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
            if (typeof resolved === 'string') {
              into.failed.push({ screen: state.screen, reason: resolved })
              // Nothing started, so nothing is left to wait
              if (starting) {
                if (waitLeft(state.screen)) yield* end(state.screen)
                continue
              }
              const left = yield* waitOut(state.screen)
              if (left) yield* run(state.screen, left)
            } else if (resolved) ready.push(resolved)
          }
          if (ready.length === 0) return
          const shown = yield* show(ready)
          for (const resolved of ready) {
            const { screen } = resolved.state
            if (!shown) {
              into.failed.push({ screen, reason: 'failed', message: 'The app is quitting' })
              continue
            }
            const outcome = outcomeOf(shown, screen)
            if (outcome === 'shown') into.changed.push(screen)
            else {
              into.failed.push({ screen, ...outcome, kind: resolved.item.kind })
              if (starting && outcome.reason !== 'failed') {
                yield* end(screen)
                continue
              }
            }
            const next = yield* settle(resolved, outcome, by)
            if (next) yield* run(screen, next)
          }
        })

      const start = (screens: string[] | undefined, playlistId: string) =>
        Effect.gen(function* () {
          const into = emptyResult()
          const { windowMode } = yield* settings.loadSettings
          const targets = windowMode
            ? [WINDOW_SCREEN]
            : [...new Set(screens ?? (yield* connectedScreens(display)))]
          const playlist = yield* playlists.getPlaylist({ id: playlistId })
          if (!playlist || isEmpty(playlist)) {
            const reason = playlist ? 'empty-playlist' : 'no-playlist'
            into.failed.push(...targets.map((screen) => ({ screen, reason }) as const))
            return into
          }
          const half = yield* halfOf(playlist)
          const states: RotationState[] = []
          for (const screen of targets) {
            yield* stopFiber(screen)
            const saved = yield* commit(screen, () => ({
              playlistId,
              sequence: playOrder(listOf(playlist, half), playlist.settings.order),
              position: 0,
              half,
              parked: null,
              ...applying,
            }))
            if (saved) states.push(saved)
          }
          yield* apply(states, into, { starting: true })
          return into
        })

      /** The rotations on `screens`, or every one; a screen with none goes in `into.failed`. */
      const rotating = (screens: readonly string[] | undefined, into: RotationResult) =>
        [...new Set(screens ?? running.keys())].flatMap((screen) => {
          const state = running.get(screen)
          if (!state) into.failed.push({ screen, reason: 'not-rotating' })
          return state ? [state] : []
        })

      const move = (screens: readonly string[] | undefined, by: Direction) =>
        Effect.gen(function* () {
          const into = emptyResult()
          const states: RotationState[] = []
          for (const state of rotating(screens, into)) {
            const { screen } = state
            const playlist = yield* playlistOf(state)
            yield* stopFiber(screen)
            if (!playlist) {
              yield* end(screen)
              into.failed.push({ screen, reason: 'no-playlist' })
              continue
            }
            const half = yield* halfOf(playlist)
            const saved = yield* commit(screen, (row) =>
              row
                ? { ...row, ...moveOn(row, playlist, half, by), ...moved(row, playlist) }
                : 'keep',
            )
            if (saved) states.push(saved)
          }
          yield* apply(states, into, { by })
          return into
        })

      const pause = (screens: readonly string[] | undefined) =>
        Effect.gen(function* () {
          const into = emptyResult()
          const unshown: Resolved[] = []
          const live: string[] = []
          for (const { screen, phase, playlistId } of rotating(screens, into)) {
            if (phase === 'paused') continue
            const playlist = yield* playlistOf({ playlistId })
            yield* stopFiber(screen)
            const now = yield* Clock.currentTimeMillis
            const saved = yield* commit(screen, (row) =>
              row
                ? {
                    ...row,
                    phase: 'paused',
                    dueAt: null,
                    remainingMs:
                      row.phase === 'waiting'
                        ? Math.max(0, (row.dueAt ?? now) - now)
                        : playlist && delayMs(playlist.settings),
                  }
                : 'keep',
            )
            if (!saved) continue
            into.changed.push(screen)
            // Paused while its item was still being applied: show that item, paused
            if (phase === 'applying') {
              const resolved = yield* resolve(saved)
              if (resolved && typeof resolved !== 'string') unshown.push(resolved)
            } else live.push(screen)
          }
          if (live.length > 0) {
            yield* Effect.ignore(supervisor.dispatch({ kind: 'pause', screens: live }))
          }
          if (unshown.length > 0) yield* show(unshown)
          return into
        })

      const resume = (screens: readonly string[] | undefined) =>
        Effect.gen(function* () {
          const into = emptyResult()
          const resumed: RotationState[] = []
          for (const { screen, phase, playlistId } of rotating(screens, into)) {
            if (phase !== 'paused') continue
            const playlist = yield* playlistOf({ playlistId })
            const half = playlist && (yield* halfOf(playlist))
            const now = yield* Clock.currentTimeMillis
            const saved = yield* commit(screen, (row) => {
              if (!row) return 'keep'
              // Day turned to night while it was paused
              if (playlist && half && half !== row.half) {
                return { ...row, ...moveOn(row, playlist, half), ...applying }
              }
              return {
                ...row,
                phase: 'waiting',
                dueAt: now + (row.remainingMs ?? 0),
                remainingMs: null,
              }
            })
            if (saved) resumed.push(saved)
          }
          if (resumed.length === 0) return into
          const answer = yield* Effect.result(
            supervisor.dispatch({ kind: 'resume', screens: resumed.map(({ screen }) => screen) }),
          )
          const reshow: RotationState[] = []
          for (const state of resumed) {
            const shown = supervisor.screens().get(state.screen)
            const playing =
              Result.isSuccess(answer) &&
              !answer.success.failed.includes(state.screen) &&
              state.phase === 'waiting' &&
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
          // In window mode one window stands in for the screens
          const { windowMode } = yield* settings.loadSettings
          const targets = screens && (windowMode ? [...screens, WINDOW_SCREEN] : screens)
          for (const { screen } of rotating(targets, into)) {
            yield* stopFiber(screen)
            yield* end(screen)
            into.changed.push(screen)
          }
          // One that gave up on a missing backend runs no more, but its row would bring it back
          yield* database.run(deleteRotations(targets))
          return into
        })

      const reload = (playlistId: string) =>
        Effect.gen(function* () {
          const into = emptyResult()
          const states = [...running.values()].filter((state) => state.playlistId === playlistId)
          if (states.length === 0) return into
          const playlist = yield* playlists.getPlaylist({ id: playlistId })
          const half = playlist && (yield* halfOf(playlist))
          const reshow: RotationState[] = []
          for (const { screen } of states) {
            yield* stopFiber(screen)
            if (!playlist || !half || isEmpty(playlist)) {
              yield* end(screen)
              into.changed.push(screen)
              continue
            }
            const delay = delayMs(playlist.settings)
            const now = yield* Clock.currentTimeMillis
            let kept = true
            const saved = yield* commit(screen, (row) => {
              if (!row) return 'keep'
              const { kept: showing, ...placed } = replan(
                row,
                playlist,
                half,
                row.phase === 'paused',
              )
              kept = showing && row.phase !== 'applying'
              if (!kept) return { ...row, ...placed, ...moved(row, playlist) }
              return {
                ...row,
                ...placed,
                dueAt: row.dueAt === null ? null : Math.min(row.dueAt, now + delay),
                remainingMs: row.remainingMs === null ? null : Math.min(row.remainingMs, delay),
              }
            })
            if (!saved) continue
            if (!kept) {
              reshow.push(saved)
              continue
            }
            into.changed.push(screen)
            if (saved.phase === 'waiting') yield* run(screen, { kind: 'wait', state: saved })
          }
          yield* apply(reshow, into)
          // The playlist's name can have changed
          yield* announce
          return into
        })

      // ── Restoring ────────────────────────────────────────────────────────

      /**
       * Reads every saved rotation, at launch, and plans it from its row alone. A
       * screen saved with a playlist and no rotation, as releases before native
       * playlists left it, starts rotating on the item it shows.
       */
      const recover = (current: ReadonlyMap<string, ScreenState>) =>
        Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis
          for (const [screen, state] of yield* database.run(savedRotations)) {
            running.set(screen, state)
            const playlist = yield* playlistOf(state)
            if (!playlist) {
              yield* end(screen)
              continue
            }
            const half = yield* halfOf(playlist)
            // One paused stays on its item, and changes lists once it is resumed
            const turned = half !== state.half && state.phase !== 'paused'
            if (!turned && planRecovery(state, now).kind !== 'switch-now') continue
            // Missed switches are not replayed: one step on from where it was
            yield* commit(screen, (row) =>
              row ? { ...row, ...moveOn(row, playlist, half), ...applying } : 'keep',
            )
          }
          for (const [screen, { item, paused }] of current) {
            const { playlistId, wallpaperId } = item
            if (!playlistId || running.has(screen)) continue
            const playlist = yield* playlists.getPlaylist({ id: playlistId })
            if (!playlist || isEmpty(playlist)) continue
            const half = yield* halfOf(playlist)
            const sequence = playOrder(listOf(playlist, half), playlist.settings.order, wallpaperId)
            yield* commit(screen, () => ({
              playlistId,
              sequence,
              position: Math.max(0, sequence.indexOf(wallpaperId)),
              half,
              parked: null,
              ...applying,
              ...(paused && { phase: 'paused', remainingMs: delayMs(playlist.settings) }),
            }))
          }
        })

      /**
       * Brings `running` in step with the rows, for a restore after launch. Its
       * fibers were stopped first, but one could have saved a switch just before.
       */
      const refresh = Effect.gen(function* () {
        const saved = yield* database.run(savedRotations)
        for (const screen of running.keys()) {
          const row = saved.get(screen)
          if (row) running.set(screen, row)
          else running.delete(screen)
        }
      })

      /**
       * In window mode one rotation is left, in the window: the one of the screen
       * whose item the window shows, as the supervisor's `restart` picks it. Out of
       * window mode the window is cleared, so its rotation ends.
       */
      const followWindowMode = (current: ReadonlyMap<string, ScreenState>) =>
        Effect.gen(function* () {
          const { windowMode } = yield* settings.loadSettings
          if (!windowMode) {
            if (running.has(WINDOW_SCREEN)) yield* end(WINDOW_SCREEN)
            return
          }
          const source = current.has(WINDOW_SCREEN) ? WINDOW_SCREEN : current.keys().next().value
          const state = source === undefined ? undefined : running.get(source)
          for (const screen of running.keys()) {
            if (screen !== WINDOW_SCREEN) yield* end(screen)
          }
          if (state && source !== WINDOW_SCREEN) yield* commit(WINDOW_SCREEN, () => state)
        })

      const restore = Effect.gen(function* () {
        // No scheduled switch runs while every screen is planned and shown again;
        // each rotation waits again from its row afterwards
        yield* FiberMap.clear(fibers)
        const into = emptyResult()
        const placed: Resolved[] = []
        const retrying: RotationState[] = []
        const resting: Step[] = []

        const instead: PlacementsFrom = (current) =>
          Effect.gen(function* () {
            yield* recovered ? refresh : recover(current)
            recovered = true
            yield* followWindowMode(current)
            const now = yield* Clock.currentTimeMillis
            for (const state of running.values()) {
              // A screen waiting out a retry waits on until it is due
              if (planRecovery(state, now).kind === 'retry-later') {
                retrying.push(state)
                continue
              }
              const resolved = yield* resolve(state)
              if (resolved && typeof resolved !== 'string') placed.push(resolved)
              else if (resolved) {
                const left = waitLeft(state.screen)
                if (left) resting.push(left)
              }
            }
            return placed.map(placementOf)
          }).pipe(
            // Every screen still comes back with what it showed
            Effect.catch((error) =>
              Effect.as(
                Effect.logError(
                  'Reading the saved rotations failed; playlists do not rotate:',
                  error,
                ),
                [],
              ),
            ),
          )
        const shown = yield* Effect.option(supervisor.dispatch({ kind: 'restart', instead }))
        if (Option.isNone(shown)) return into

        for (const state of retrying) yield* run(state.screen, { kind: 'retry', state, by: 1 })
        for (const left of resting) yield* run(left.state.screen, left)
        for (const resolved of placed) {
          const { screen } = resolved.state
          const outcome = outcomeOf(shown.value, screen)
          if (outcome === 'shown') into.changed.push(screen)
          else into.failed.push({ screen, ...outcome })
          const next = yield* settle(resolved, outcome)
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
            return restore
          case 'wake':
            return wake
        }
        throw new Error('Unsupported rotation command', { cause: command satisfies never })
      }

      return RotationService.of({
        dispatch: (command) =>
          lock.withPermit(handle(command)).pipe(
            Effect.catch((error) =>
              Effect.as(
                Effect.logError(`Rotation command ${command.kind} failed:`, error),
                unsaved(command),
              ),
            ),
            Effect.forkIn(scope, { startImmediately: true }),
            Effect.flatMap(Fiber.join),
          ),

        rotations: () =>
          new Map(
            [...running].map(([screen, state]) => [
              screen,
              toRotation(state, supervisor.screens().get(screen)?.item),
            ]),
          ),
      })
    }),
  )
}
