import { setTimeout as sleep } from 'node:timers/promises'
import { IMAGE_BACKEND } from '@wallpaperx/contracts/provider'
import { WINDOW_SCREEN } from '@wallpaperx/contracts/wallpaper'
import type { IRenderer } from '../renderer.interface'
import type { RenderSession, StartResult } from '../renderer.types'
import type { ImageLaunch } from './image.types'
import {
  BackendProcesses,
  REPLACE_GRACE_MS,
  checkBackend,
  debugLog,
  exitedEarly,
  imageFileOf,
  imageScalingOf,
  killMatching,
  pipeOutput,
  savedImageFile,
  waitForExit,
} from '../renderer.utils'
import {
  IMAGE_COMMAND,
  IMAGE_QUITTING_MESSAGE,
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
class ImageRenderer implements IRenderer {
  private static instance: ImageRenderer | null = null

  readonly kinds = ['image'] as const

  private processes = new BackendProcesses(IMAGE_COMMAND)
  private closed = false

  private constructor() {}

  /** The one renderer for still images. */
  static getInstance(): ImageRenderer {
    if (!ImageRenderer.instance) ImageRenderer.instance = new ImageRenderer()
    return ImageRenderer.instance
  }

  /**
   * Start one swaybg for each screen in `screens`, all or none. An image swaybg
   * cannot read, or a compositor without a layer shell, makes it die at once,
   * which counts as `exited-early`; for a WebP image, the message says which
   * loader is missing. Window mode is refused: swaybg has no window.
   */
  async start(request: Parameters<IRenderer['start']>[0]): Promise<StartResult> {
    const { screens, item } = request
    if (this.closed) return this.quitting()
    if (screens.length === 0) return { ok: false, reason: 'failed', message: 'No screens given' }
    if (screens.includes(WINDOW_SCREEN)) {
      return { ok: false, reason: 'failed', message: IMAGE_WINDOW_MODE_MESSAGE }
    }
    // Not on PATH, or a swaybg whose help lacks a flag the renderer passes
    const { refusal } = await checkBackend(IMAGE_BACKEND)
    if (refusal) return refusal

    const file = await imageFileOf(item.wallpaperId)
    if (file === null) {
      return { ok: false, reason: 'failed', message: 'This image is not in the library' }
    }
    const mode = swaybgMode(await imageScalingOf(item.wallpaperId))

    const onExit = (lost: readonly string[]) => request.onExit(lost)
    let launches: ImageLaunch[]
    try {
      launches = screens.map((screen) => this.spawn(screen, file, mode, onExit))
    } catch (error) {
      return {
        ok: false,
        reason: 'failed',
        message: error instanceof Error ? error.message : 'Failed to start swaybg',
      }
    }

    const died = await Promise.all(
      launches.map((launch) => exitedEarly(launch.proc, IMAGE_START_GRACE_MS)),
    )
    if (this.closed) return this.quitting()
    if (died.some(Boolean)) {
      for (const launch of launches) this.processes.kill(launch.proc)
      return isWebpFile(file)
        ? { ok: false, reason: 'exited-early', message: IMAGE_WEBP_MESSAGE }
        : { ok: false, reason: 'exited-early' }
    }

    for (const launch of launches) launch.handOut()
    return { ok: true, sessions: launches.map((launch) => this.session(launch)) }
  }

  /**
   * Kill a swaybg an earlier run left showing `item` on `screens`, found by its
   * screen and image. Does nothing when the library cannot name the image, so
   * a swaybg the compositor runs for its own background is never killed.
   */
  async clear({ screens, item }: Parameters<IRenderer['clear']>[0]): Promise<void> {
    const file = await savedImageFile(item.wallpaperId)
    if (file === null) return
    const patterns = screens
      .filter((screen) => screen !== WINDOW_SCREEN)
      .map((screen) => imageScreenPattern(screen, file))
    // Give the compositor a moment to drop the killed surface
    if (await killMatching(patterns)) await sleep(REPLACE_GRACE_MS)
  }

  /** Kill every swaybg this renderer started, and refuse new ones. */
  shutdown(): void {
    this.closed = true
    this.processes.killAll()
  }

  // ── Private ────────────────────────────────────────────────────────────

  /** Spawn swaybg drawing `file` on `screen`, and hold back `onExit` until `start` hands it out. */
  private spawn(
    screen: string,
    file: string,
    mode: string,
    onExit: (screens: readonly string[]) => void,
  ): ImageLaunch {
    if (this.closed) throw new Error(IMAGE_QUITTING_MESSAGE)
    const args = swaybgArgs(screen, file, mode)
    const addLine = debugLog.open(screen, `${IMAGE_COMMAND} ${args.join(' ')}`)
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
  }

  private quitting(): StartResult {
    return { ok: false, reason: 'failed', message: IMAGE_QUITTING_MESSAGE }
  }

  /** The session that stops the swaybg drawing one screen. A still image has nothing to pause. */
  private session({ screen, proc }: ImageLaunch): RenderSession {
    return {
      screens: [screen],
      stop: async () => {
        this.processes.kill(proc)
        await waitForExit(proc)
      },
      pause: async () => true,
      resume: async () => true,
    }
  }
}

export const imageRenderer = ImageRenderer.getInstance()
