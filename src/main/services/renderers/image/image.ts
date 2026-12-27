import { IMAGE_HOST_PROGRAM } from '@wallpaperx/contracts/provider'
import { WINDOW_SCREEN } from '@wallpaperx/contracts/wallpaper'
import {
  ExitedEarly,
  StartFailed,
  type IRenderer,
  type RenderSession,
  type StartError,
} from '@wallpaperx/contracts/renderer'
import { Effect, Exit, type Scope } from 'effect'
import type { ImageLaunch } from './image.types'
import {
  HostProgramProcesses,
  QUITTING_MESSAGE,
  REPLACE_GRACE_MS,
  checkHostProgram,
  exitedEarly,
  imageScalingOf,
  killMatching,
  pipeOutput,
  quitting,
  savedPathOf,
  wallpaperPathOf,
} from '../renderer.utils'
import type { OnExit, RendererDeps } from '../renderer.types'
import {
  IMAGE_COMMAND,
  IMAGE_START_GRACE_MS,
  IMAGE_WEBP_MESSAGE,
  IMAGE_WINDOW_MODE_MESSAGE,
  imageScreenPattern,
  isWebpFile,
  swaybgArgs,
  swaybgMode,
} from './image.utils'

/**
 * Shows still images with swaybg, one process per screen, so changing or
 * stopping one screen never restarts another, and a screen swaybg is not given
 * is never drawn on: `linux-wallpaperengine` keeps the screens it has. Each
 * start finds the image in the library and reads the scaling from the settings
 * and the wallpaper's overrides as they are then. A still image has nothing to
 * pause, so pausing always succeeds and changes nothing. See
 * docs/adr/0010-swaybg-draws-images.md.
 */
export class ImageRenderer implements IRenderer {
  readonly kinds = ['image'] as const

  private processes = new HostProgramProcesses(IMAGE_COMMAND)
  private closed = false

  /** `deps` holds the services it reads, from the renderer service's layer. */
  constructor(private readonly deps: RendererDeps) {}

  /**
   * Start one swaybg for each screen in `screens`, all or none. An image swaybg
   * cannot read, or a compositor without a layer shell, makes it die at once,
   * which is `ExitedEarly`; for a WebP image, the message says which loader is
   * missing. Window mode is refused: swaybg has no window.
   */
  readonly start = Effect.fnUntraced(function* (
    this: ImageRenderer,
    request: Parameters<IRenderer['start']>[0],
  ): Effect.fn.Return<RenderSession[], StartError, Scope.Scope> {
    const { screens, item } = request
    if (this.closed) return yield* quitting()
    if (screens.length === 0) return yield* new StartFailed({ message: 'No screens given' })
    if (screens.includes(WINDOW_SCREEN)) {
      return yield* new StartFailed({ message: IMAGE_WINDOW_MODE_MESSAGE })
    }
    // Not on PATH, or a swaybg whose help lacks a flag the renderer passes
    yield* checkHostProgram(this.deps, IMAGE_HOST_PROGRAM)

    const file = yield* wallpaperPathOf(this.deps, item.wallpaperId)
    if (file === null) {
      return yield* new StartFailed({ message: 'This image is not in the library' })
    }
    const mode = swaybgMode(yield* imageScalingOf(this.deps, item.wallpaperId))

    const onExit = (lost: readonly string[]) => request.onExit(lost)
    const launches = yield* Effect.forEach(screens, (screen) =>
      this.spawn(screen, file, mode, onExit),
    )

    const died = yield* Effect.forEach(
      launches,
      (launch) => exitedEarly(launch.proc, IMAGE_START_GRACE_MS),
      { concurrency: 'unbounded' },
    )
    if (this.closed) return yield* quitting()
    // The start fails, so every swaybg it spawned is killed
    if (died.some(Boolean)) {
      return yield* new ExitedEarly(isWebpFile(file) ? { message: IMAGE_WEBP_MESSAGE } : {})
    }

    for (const launch of launches) launch.handOut()
    return launches.map((launch) => this.session(launch))
  }, Effect.scoped)

  /**
   * Kill a swaybg an earlier run left showing `item` on `screens`, found by its
   * screen and image. Does nothing when the library cannot name the image, so
   * a swaybg the compositor runs for its own background is never killed.
   */
  readonly clear = Effect.fnUntraced(function* (
    this: ImageRenderer,
    { screens, item }: Parameters<IRenderer['clear']>[0],
  ) {
    const file = yield* savedPathOf(this.deps, item.wallpaperId)
    if (file === null) return
    const patterns = screens
      .filter((screen) => screen !== WINDOW_SCREEN)
      .map((screen) => imageScreenPattern(screen, file))
    // Give the compositor a moment to drop the killed surface
    if (yield* killMatching(patterns)) yield* Effect.sleep(REPLACE_GRACE_MS)
  })

  /** Kill every swaybg this renderer started, and refuse new ones. */
  shutdown(): void {
    this.closed = true
    this.processes.killAll()
  }

  // ── Private ────────────────────────────────────────────────────────────

  /**
   * Spawn swaybg drawing `file` on `screen`, as a resource of the current
   * scope, killed when the start fails, and hold back `onExit` until `start`
   * hands it out.
   */
  private spawn(
    screen: string,
    file: string,
    mode: string,
    onExit: OnExit,
  ): Effect.Effect<ImageLaunch, StartFailed, Scope.Scope> {
    const launch = Effect.try({
      try: (): ImageLaunch => {
        if (this.closed) throw new Error(QUITTING_MESSAGE)
        const args = swaybgArgs(screen, file, mode)
        const addLine = this.deps.debugLog.open(screen, `${IMAGE_COMMAND} ${args.join(' ')}`)
        let handedOut = false
        const proc = this.processes.spawn(args, {
          stdio: addLine ? ['ignore', 'pipe', 'pipe'] : ['ignore', 'ignore', 'pipe'],
          onExit: ({ killed }) => {
            if (handedOut && !killed && !this.closed) onExit([screen])
          },
        })
        pipeOutput(proc, addLine)
        return {
          screen,
          proc,
          handOut: () => {
            handedOut = true
          },
        }
      },
      catch: (error) =>
        new StartFailed({
          message: error instanceof Error ? error.message : 'Failed to start swaybg',
        }),
    })
    return Effect.acquireRelease(launch, ({ proc }, exit) =>
      Exit.isSuccess(exit) ? Effect.void : this.processes.stop(proc),
    )
  }

  /** The session that stops the swaybg drawing one screen. A still image has nothing to pause. */
  private session({ screen, proc }: ImageLaunch): RenderSession {
    return {
      screens: [screen],
      stop: this.processes.stop(proc),
      pause: Effect.succeed(true),
      resume: Effect.succeed(true),
    }
  }
}
