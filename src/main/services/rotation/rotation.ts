import {
  Cause,
  Clock,
  Context,
  Deferred,
  Effect,
  Fiber,
  FiberMap,
  Layer,
  Option,
  Result,
  Semaphore,
  Stream,
} from 'effect'
import type { Playlist, Rotation } from '@wallpaperx/contracts/playlist'
import { followsTheme } from '@wallpaperx/playlist'
import type { WallpaperKey } from '@wallpaperx/contracts/provider'
import type { PlacementsFrom, ScreenState } from '@wallpaperx/contracts/supervisor'
import { IMAGE_WINDOW_MODE_MESSAGE, WINDOW_SCREEN } from '@wallpaperx/contracts/wallpaper'
import { DatabaseService } from '../database/database'
import { DisplayService } from '../display'
import { InvalidationService } from '../invalidation'
import { PlaylistService } from '../playlists/playlist'
import { ProviderService } from '../providers/provider'
import { SettingsService } from '../settings'
import { SupervisorService } from '../supervisor/supervisor'
import { SystemThemeService } from '../system-theme/system-theme'
import { logFailures } from '../../utils/effect'
import { fileExists } from '../../utils/host'
import { connectedScreens } from '../../utils/supervisor'
import {
  changeRotation,
  deleteRotations,
  savedRotations,
  saveSeenTheme,
  seenTheme,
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
  Unresolved,
} from './rotation.types'
import {
  APPLYING,
  DAY_MS,
  FOLLOW_DEBOUNCE_MS,
  canShow,
  delayMs,
  emptyResult,
  hasNoItems,
  isOrderOf,
  listOf,
  moveOn,
  nextTurn,
  outcomeOf,
  placementOf,
  planRecovery,
  playOrder,
  retryDelayMs,
  skip,
  sleepUntil,
  startOver,
  takeUp,
  toRotation,
  triggeredBy,
  unsaved,
} from './rotation.utils'

/**
 * Runs each screen's playlist: saves the next switch, shows it through the
 * supervisor, waits until it is due, and picks up from the saved rows after a
 * restart. One fiber per rotating screen sleeps until the deadline saved in
 * `playlist_rotations`. Every write raises the row's revision; scheduled work
 * writes only while the row still has the revision it was scheduled under, and a
 * command replaces the screen's fiber, which ends its wait at once. The wait of a day
 * and night playlist ends too when the clock or the sun says it is the other list's turn. One more fiber
 * follows the desktop's theme and the library: it starts the playlist a switch of
 * theme triggers, and reloads one whose rules stand for other wallpapers since
 * (docs/adr/0016-every-playlist-is-smart.md). The fibers live in the layer's scope,
 * so they stop with the app and the rows stay for the next launch. See
 * docs/adr/0006-playlist-rotation-on-effect-fibers.md.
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
      // What each screen had before a playlist that has shown nothing on it yet
      const replaced = new Map<string, { rotation?: RotationState; wallpaper?: ScreenState }>()
      // Whether the launch restore has read the saved rows
      let recovered = false
      // Done once the first restore has shown the screens
      const restored = yield* Deferred.make<void>()

      const announce = Effect.sync(() => invalidation.emit('wallpaper.applied'))
      const playlistOf = (state: Pick<RotationState, 'playlistId'>) =>
        playlists.getPlaylist({ id: state.playlistId })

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
          replaced.delete(screen)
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
       * The item `state` shows. One that is not installed, or an image in window
       * mode, which has no renderer for it, is skipped, as a failure: the next one is
       * saved and tried, after one library scan in case it moved. After a full cycle
       * of failures the rotation ends. Answers the reason when there is nothing to
       * show, with what the screen does next, or undefined when the row moved on.
       */
      const resolve = (first: RotationState, by: Direction = 1) =>
        Effect.gen(function* () {
          const playlist = yield* playlistOf(first)
          if (!playlist) {
            yield* end(first.screen)
            const gone: Unresolved = { reason: 'no-playlist' }
            return gone
          }
          const delay = delayMs(playlist.settings)
          let state = first
          let rescanned = false
          let message: string | undefined
          while (true) {
            const id = state.sequence[state.position]
            let found = yield* locate(id)
            if (found === null && !rescanned) {
              rescanned = true
              yield* provider.readLibrary({ settled: true })
              found = yield* locate(id)
            }
            if (found !== null && canShow(found.kind, state.screen)) {
              const resolved: Resolved = {
                state,
                item: { kind: found.kind, wallpaperId: id, playlistId: playlist.id },
                delay,
                overrides: JSON.stringify(playlist.settings.overrides ?? {}),
              }
              return resolved
            }

            const failures = state.failures + 1
            if (found !== null) message = IMAGE_WINDOW_MODE_MESSAGE
            yield* Effect.logWarning(
              `Rotation on ${state.screen}: skipping ${id}: ${found === null ? 'not installed' : IMAGE_WINDOW_MODE_MESSAGE}`,
            )
            if (failures >= state.sequence.length) {
              const next = yield* giveUp(state, playlist)
              const nothing: Unresolved = { reason: 'nothing-playable', message, next }
              return nothing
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
       * Ends rotation `state`, which could show no item of `playlist`. One with another list
       * to turn to waits for that instead, with an item of that list on the screen. When it
       * never showed one, answers the step that gives the screen back what the
       * start replaced, its rotation or wallpaper, as a show stops the old backend
       * before it knows whether the new one starts.
       */
      const giveUp = (state: RotationState, playlist: Playlist | null) =>
        Effect.gen(function* () {
          const { screen } = state
          if (playlist && playlist.resting.length > 0 && !replaced.has(screen)) {
            return yield* sitOut(state)
          }
          yield* Effect.logWarning(
            `Rotation on ${screen}: no item of its playlist could be shown, so it ends`,
          )
          const { rotation, wallpaper } = replaced.get(screen) ?? {}
          yield* end(screen)
          if (rotation) {
            const back = yield* commit(screen, () => rotation)
            yield* announce
            if (!back || (back.phase === 'paused' && stillShows(back))) return undefined
            return { kind: 'apply', state: back, by: 1 } satisfies Step
          }
          return wallpaper?.live ? ({ kind: 'put-back', wallpaper } satisfies Step) : undefined
        })

      /** `state` waits for the turn of its other list, or a day, with that one's last item shown. */
      const sitOut = (state: RotationState) =>
        Effect.gen(function* () {
          const { screen, half, parked } = state
          yield* Effect.logWarning(
            `Rotation on ${screen}: no item of its ${half} list could be shown, so it waits for the other`,
          )
          const paused = state.phase === 'paused'
          const dueAt = (yield* Clock.currentTimeMillis) + DAY_MS
          const left = yield* commit(
            screen,
            () => ({
              ...state,
              phase: paused ? 'paused' : 'waiting',
              dueAt: paused ? null : dueAt,
              remainingMs: paused ? DAY_MS : null,
              failures: 0,
            }),
            state.revision,
          )
          yield* announce
          if (!left) return undefined
          const after = paused ? undefined : ({ kind: 'wait', state: left } satisfies Step)
          const id = parked?.sequence[parked.position]
          const found = id && (yield* locate(id))
          if (!found) return after
          const item = { kind: found.kind, wallpaperId: id, playlistId: state.playlistId }
          return {
            kind: 'put-back',
            wallpaper: { item, paused, live: false },
            after,
          } satisfies Step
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

      /** Whether a backend shows the item `state` is on, playing or paused. */
      const stillShows = ({ screen, sequence, position }: RotationState) => {
        const shown = supervisor.screens().get(screen)
        return shown?.live === true && shown.item.wallpaperId === sequence[position]
      }

      /**
       * What follows a show of `resolved`. Shown: an applying rotation starts its
       * wait, a waiting one waits for the rest, a paused one waits for resume. A
       * failure counts, saves the next item and retries after a pause. After a full
       * cycle of failures the rotation gives up, or keeps its row for a later launch
       * when it is the backend that is missing or unusable and it had shown an item.
       */
      const settle = ({ state, delay, overrides }: Resolved, outcome: Outcome, by: Direction = 1) =>
        Effect.gen(function* () {
          const { screen } = state
          const now = yield* Clock.currentTimeMillis
          if (outcome === 'shown') {
            startedWith.set(screen, overrides)
            replaced.delete(screen)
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
            const missing =
              outcome.reason === 'missing-backend' || outcome.reason === 'unusable-backend'
            const playlist = yield* playlistOf(state)
            if (!missing || replaced.has(screen) || (playlist?.resting.length ?? 0) > 0) {
              return yield* giveUp(state, playlist)
            }
            running.delete(screen)
            yield* announce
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
              const { state } = current
              // Read first, so a turn that comes while the playlist is read is not missed
              const now = yield* Clock.currentTimeMillis
              const playlist = yield* playlistOf(state)
              const turned = playlist && playlist.half !== state.half
              const turn =
                playlist && !turned
                  ? yield* nextTurn(playlist, now, settings.getSetting('city'))
                  : null
              if (!turned) yield* sleepUntil(Math.min(state.dueAt ?? 0, turn ?? Infinity))
              return { kind: 'switch', state } satisfies Step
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
              const { dueAt: due } = current.state
              if (
                playlist.half === current.state.half &&
                (due ?? 0) > (yield* Clock.currentTimeMillis)
              ) {
                // The clock says it is the other list's turn, but that one passes
                return { kind: 'wait', state: current.state } satisfies Step
              }
              if (playlist.wallpapers.length === 0) {
                // Its rules find nothing now: the screen keeps its item for another interval
                const dueAt = (yield* Clock.currentTimeMillis) + delayMs(playlist.settings)
                const waiting = yield* commit(
                  screen,
                  (row) => (row ? { ...row, dueAt } : 'keep'),
                  current.state.revision,
                )
                return waiting && ({ kind: 'wait', state: waiting } satisfies Step)
              }
              const switched = yield* commit(
                screen,
                (row) => (row ? { ...row, ...moveOn(row, playlist), ...APPLYING } : 'keep'),
                current.state.revision,
              )
              return switched && ({ kind: 'apply', state: switched, by: 1 } satisfies Step)
            }
            case 'apply': {
              const resolved = yield* resolve(current.state, current.by)
              if (!resolved || 'reason' in resolved) return resolved?.next
              if (alreadyShowing(resolved)) {
                yield* announce
                return yield* settle(resolved, 'shown', current.by)
              }
              const shown = yield* show([resolved])
              return shown && (yield* settle(resolved, outcomeOf(shown, screen), current.by))
            }
            case 'put-back': {
              if (supervisor.screens().get(screen)?.live) return current.after
              const { item, paused } = current.wallpaper
              const placements = [{ screens: [screen], item, paused }]
              yield* Effect.ignore(supervisor.dispatch({ kind: 'show', placements }))
              yield* announce
              return current.after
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

      /**
       * Goes on with `next` after a command. A wallpaper is put back before the
       * command answers, so the screen is saved with it by then.
       */
      const goOn = (screen: string, next: Step) =>
        next.kind === 'put-back'
          ? Effect.flatMap(advance(screen, next), (after) =>
              after ? run(screen, after) : Effect.void,
            )
          : run(screen, next)

      const stopFiber = (screen: string) => FiberMap.remove(fibers, screen)

      // ── Commands ─────────────────────────────────────────────────────────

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
            if (resolved && 'reason' in resolved) {
              const { reason, message, next } = resolved
              into.failed.push({ screen: state.screen, reason, message })
              if (next) yield* goOn(state.screen, next)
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
            }
            const undone = starting && outcome !== 'shown' && outcome.reason !== 'failed'
            const next = yield* undone
              ? giveUp(resolved.state, null)
              : settle(resolved, outcome, by)
            if (next) yield* goOn(screen, next)
          }
        })

      const start = (screens: string[] | undefined, playlistId: string) =>
        Effect.gen(function* () {
          const into = emptyResult()
          const { windowMode } = yield* settings.loadSettings
          const targets = windowMode
            ? [WINDOW_SCREEN]
            : [...new Set(screens ?? (yield* connectedScreens(display)))]
          let playlist = yield* playlists.getPlaylist({ id: playlistId })
          if (playlist && followsTheme(playlist)) {
            // What its rules stand for is only known once the themes have been scanned
            yield* provider.readLibrary({ settled: true })
            playlist = yield* playlists.getPlaylist({ id: playlistId })
          }
          if (!playlist || playlist.wallpapers.length === 0) {
            const empty = playlist && hasNoItems(playlist) ? 'empty-playlist' : 'nothing-now'
            const reason = playlist ? empty : 'no-playlist'
            into.failed.push(...targets.map((screen) => ({ screen, reason }) as const))
            return into
          }
          const states: RotationState[] = []
          const shown = supervisor.screens()
          for (const screen of targets) {
            yield* stopFiber(screen)
            const rotation = running.get(screen)
            // A start over one that never showed anything replaces what that one did
            const earlier = rotation && replaced.get(screen)
            replaced.set(screen, earlier ?? { rotation, wallpaper: shown.get(screen) })
            const saved = yield* commit(screen, () => ({
              playlistId,
              sequence: playOrder(playlist.wallpapers, playlist.settings.order),
              position: 0,
              half: playlist.half,
              parked: null,
              ...APPLYING,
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
            if (playlist && playlist.wallpapers.length === 0) {
              into.failed.push({ screen, reason: 'nothing-now' })
              continue
            }
            yield* stopFiber(screen)
            if (!playlist) {
              yield* end(screen)
              into.failed.push({ screen, reason: 'no-playlist' })
              continue
            }
            const saved = yield* commit(screen, (row) =>
              row ? startOver({ ...row, ...moveOn(row, playlist, by) }, playlist.settings) : 'keep',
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
              if (resolved && 'item' in resolved) unshown.push(resolved)
              else if (resolved?.next) yield* goOn(screen, resolved.next)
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
            const now = yield* Clock.currentTimeMillis
            const saved = yield* commit(screen, (row) => {
              if (!row) return 'keep'
              // The other list's turn came while it was paused
              if (playlist && playlist.wallpapers.length > 0 && playlist.half !== row.half) {
                return { ...row, ...moveOn(row, playlist), ...APPLYING }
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
            const playing =
              Result.isSuccess(answer) &&
              !answer.success.failed.includes(state.screen) &&
              state.phase === 'waiting' &&
              stillShows(state)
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

      const reload = (playlistId: string, into = emptyResult()) =>
        Effect.gen(function* () {
          const states = [...running.values()].filter((state) => state.playlistId === playlistId)
          if (states.length === 0) return into
          const playlist = yield* playlists.getPlaylist({ id: playlistId })
          const reshow: RotationState[] = []
          for (const { screen, sequence, position } of states) {
            if (!playlist || hasNoItems(playlist)) {
              yield* stopFiber(screen)
              yield* end(screen)
              into.changed.push(screen)
              continue
            }
            // Its rules find nothing now: the screen keeps its item, and its wait goes on
            if (playlist.wallpapers.length === 0) continue
            yield* stopFiber(screen)
            const now = yield* Clock.currentTimeMillis
            const saved = yield* commit(screen, (row) =>
              row ? takeUp(row, playlist, now) : 'keep',
            )
            if (!saved) continue
            const kept = saved.sequence[saved.position] === sequence[position]
            if (!kept || saved.phase === 'applying') {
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

      const reloadAll = Effect.gen(function* () {
        const into = emptyResult()
        const playing = new Set([...running.values()].map(({ playlistId }) => playlistId))
        yield* Effect.forEach(playing, (id) => reload(id, into), { discard: true })
        return into
      })

      // ── Restoring ────────────────────────────────────────────────────────

      /**
       * Reads every saved rotation, at launch, and plans it from its row and what its
       * playlist plays now, which a theme changed since can have changed. A screen
       * saved with a playlist and no rotation, as releases before native playlists
       * left it, starts rotating on the item it shows.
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
            const { wallpapers } = playlist
            const { order } = playlist.settings
            // Its rules find nothing now: the screen comes back with the item it had
            if (wallpapers.length === 0) continue
            const due = planRecovery(state, now).kind === 'switch-now'
            const same = isOrderOf(state.sequence, listOf(state, playlist), order)
            // One paused stays on its item, and changes lists once it is resumed
            const turned = state.half !== playlist.half && state.phase !== 'paused'
            if (same && !due && !turned) continue
            yield* commit(screen, (row) => {
              if (!row) return 'keep'
              const placed = same && !turned ? row : takeUp(row, playlist, now)
              // Missed switches are not replayed: one step on from where it was
              return due && placed.phase === 'waiting'
                ? { ...placed, ...moveOn(placed, playlist), ...APPLYING }
                : placed
            })
          }
          for (const [screen, { item, paused }] of current) {
            const { playlistId, wallpaperId } = item
            if (!playlistId || running.has(screen)) continue
            const playlist = yield* playlists.getPlaylist({ id: playlistId })
            if (!playlist || playlist.wallpapers.length === 0) continue
            const sequence = playOrder(playlist.wallpapers, playlist.settings.order, wallpaperId)
            yield* commit(screen, () => ({
              playlistId,
              sequence,
              position: Math.max(0, sequence.indexOf(wallpaperId)),
              half: playlist.half,
              parked: null,
              ...APPLYING,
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
       * whose item the window shows, as the supervisor's `restart` picks it, or one
       * that has shown nothing yet, with what it replaced. Out of window mode the
       * window is cleared, so its rotation ends.
       */
      const followWindowMode = (current: ReadonlyMap<string, ScreenState>) =>
        Effect.gen(function* () {
          const { windowMode } = yield* settings.loadSettings
          if (!windowMode) {
            if (running.has(WINDOW_SCREEN)) yield* end(WINDOW_SCREEN)
            return
          }
          const known = [...current.keys(), ...running.keys()]
          const source = known.includes(WINDOW_SCREEN) ? WINDOW_SCREEN : known[0]
          const state = running.get(source)
          const before = replaced.get(source)
          for (const screen of running.keys()) {
            if (screen !== WINDOW_SCREEN) yield* end(screen)
          }
          if (!state || source === WINDOW_SCREEN) return
          yield* commit(WINDOW_SCREEN, () => state)
          if (before) replaced.set(WINDOW_SCREEN, before)
        })

      const restore = Effect.gen(function* () {
        // No scheduled switch runs while every screen is planned and shown again;
        // each rotation waits again from its row afterwards
        yield* FiberMap.clear(fibers)
        const into = emptyResult()
        const placed: Resolved[] = []
        const retrying: RotationState[] = []
        const givenUp: [screen: string, next: Step][] = []

        const instead: PlacementsFrom = (current) =>
          Effect.gen(function* () {
            yield* recovered ? refresh : recover(current)
            recovered = true
            yield* followWindowMode(current)
            const now = yield* Clock.currentTimeMillis
            // One that gives up here changes `running`
            const planned = [...running.values()]
            for (const state of planned) {
              // A screen waiting out a retry waits on until it is due
              if (planRecovery(state, now).kind === 'retry-later') {
                retrying.push(state)
                continue
              }
              const resolved = yield* resolve(state)
              if (resolved && 'item' in resolved) placed.push(resolved)
              else if (resolved?.next) givenUp.push([state.screen, resolved.next])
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
        yield* Deferred.succeed(restored, undefined)

        for (const [screen, next] of givenUp) yield* goOn(screen, next)
        for (const state of retrying) yield* run(state.screen, { kind: 'retry', state, by: 1 })
        for (const resolved of placed) {
          const { screen } = resolved.state
          const outcome = outcomeOf(shown.value, screen)
          if (outcome === 'shown') into.changed.push(screen)
          else into.failed.push({ screen, ...outcome })
          const next = yield* settle(resolved, outcome)
          if (next) yield* goOn(screen, next)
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
            return command.playlistId ? reload(command.playlistId) : reloadAll
          case 'restore':
            return restore
          case 'wake':
            return wake
        }
        throw new Error('Unsupported rotation command', { cause: command satisfies never })
      }

      const perform = (command: RotationCommand) =>
        lock
          .withPermit(handle(command))
          .pipe(
            Effect.catch((error) =>
              Effect.as(
                Effect.logError(`Rotation command ${command.kind} failed:`, error),
                unsaved(command),
              ),
            ),
          )

      // ── Following the desktop's theme and the library ────────────────────

      /**
       * Starts the playlist whose trigger the desktop's switch of theme pulls, on
       * every screen: the first in line that has a wallpaper to show. One that plays
       * already, on whichever screens, is left to `follow`. The theme is recorded once
       * it has been seen to, so a switch the app did not live to finish, or was closed
       * for, counts at the next launch.
       */
      const pullTrigger = Effect.gen(function* () {
        const theme = yield* systemTheme.getTheme()
        const before = yield* database.run(seenTheme)
        if (before && before.name === theme.name && before.scheme === theme.scheme) return
        if (before && (yield* playlists.getPlaylists).some(({ startWhen }) => startWhen)) {
          yield* provider.readLibrary({ settled: true })
          const inLine = triggeredBy(theme, yield* playlists.getPlaylists)
          const { windowMode } = yield* settings.loadSettings
          const shows = (id: WallpaperKey) =>
            Effect.map(
              locate(id),
              (found) => found !== null && canShow(found.kind, windowMode ? WINDOW_SCREEN : null),
            )
          const triggered = yield* Effect.findFirst(inLine, ({ wallpapers }) =>
            Effect.map(Effect.findFirst(wallpapers, shows), Option.isSome),
          )
          const playing = new Set([...running.values()].map(({ playlistId }) => playlistId))
          if (Option.isSome(triggered) && !playing.has(triggered.value.id)) {
            const { id: playlistId, name } = triggered.value
            const { changed, failed } = yield* perform({ kind: 'start', playlistId })
            for (const { screen, reason } of failed) {
              yield* Effect.logWarning(`${name} did not start on ${screen}: ${reason}`)
            }
            if (changed.length > 0) yield* playlists.stampLastApplied(playlistId)
          }
        }
        yield* database.run(saveSeenTheme(theme))
      })

      /**
       * Reloads the running playlists whose rules stand for other wallpapers since.
       * Asks once the library holds what the providers found, so a folder that is
       * being replaced does not empty a playlist for a moment. Runs after the launch
       * restore too, which shows the screens from the library as last saved: the
       * theme can be one no scan has seen.
       */
      const follow = Effect.gen(function* () {
        const playing = new Set([...running.values()].map(({ playlistId }) => playlistId))
        const found = yield* Effect.forEach(playing, (id) => playlists.getPlaylist({ id }))
        const rules = found.filter(
          (playlist) => playlist && (followsTheme(playlist) || playlist.dayNight),
        )
        if (rules.length === 0) return
        yield* provider.readLibrary({ settled: true })
        for (const playlistId of rules.flatMap((playlist) => playlist?.id ?? [])) {
          const playlist = yield* playlists.getPlaylist({ id: playlistId })
          const same = [...running.values()].every(
            (state) =>
              !playlist ||
              state.playlistId !== playlistId ||
              ((state.half === playlist.half || state.phase === 'paused') &&
                isOrderOf(state.sequence, listOf(state, playlist), playlist.settings.order)),
          )
          if (!same) yield* perform({ kind: 'reload', playlistId })
        }
      })
      // Not before the launch restore, which has to find the rows as they were saved
      yield* Stream.fromEffect(Deferred.await(restored)).pipe(
        Stream.concat(
          invalidation.subscribe.pipe(
            Stream.filter(
              (key) => key === 'settings.systemTheme' || key === 'wallpaper.getWallpapers',
            ),
          ),
        ),
        Stream.debounce(FOLLOW_DEBOUNCE_MS),
        Stream.runForEach(() =>
          Effect.andThen(
            logFailures('Starting the playlist of a theme failed:')(pullTrigger),
            logFailures('Following the theme and the library failed:')(follow),
          ),
        ),
        Effect.forkScoped,
      )

      return RotationService.of({
        // In this service's scope, so a caller that goes away cannot cut a switch short
        dispatch: (command) =>
          perform(command).pipe(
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
