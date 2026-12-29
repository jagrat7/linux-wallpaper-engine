import type { ChildProcess } from 'node:child_process'
import type { Socket } from 'node:net'
import type { WallpaperTransition } from '@wallpaperx/contracts/app'
import type { ScalingOption } from '@wallpaperx/contracts/display'
import type { WallpaperKey } from '@wallpaperx/contracts/provider'
import type { Deferred } from 'effect'
import type { OnExit } from '../renderer.types'

/** The settings one daemon has for every screen. */
export interface DaemonSettings {
  fps: number
  fullscreen: 'pause' | 'off'
  automute: boolean
  assetsDir: string | null
  /** How the next wallpaper comes on. */
  transition: WallpaperTransition
}

/** What the daemon's `show` takes for one wallpaper, in the daemon's own names. */
export interface ShowArgs {
  path: string
  scaling: ScalingOption
  properties: Record<string, string>
  particles: boolean
  volume: number
  mouse: boolean
  audio_processing: boolean
  parallax: boolean
}

/** What one screen of the daemon shows. */
export interface DaemonScreen {
  wallpaperId: WallpaperKey
  args: ShowArgs
  paused: boolean
  /** The start that put it there, told when the daemon is lost. Also tells an old session it no longer has the screen. */
  onExit: OnExit
}

/** The daemon's answer to one command. */
export type DaemonReply = { ok: true; result?: DaemonStatus } | { ok: false; error: string }

/** The part of the daemon's `status` the app reads. */
export interface DaemonStatus {
  /** `covered` once the screen has a picture on it. */
  screens?: Record<string, { connected?: boolean; covered?: boolean }>
}

/** One line the daemon sends. A slow command answers `accepted` before its real answer. */
export interface DaemonLine {
  id?: number
  ok?: boolean
  status?: string
  error?: string
  result?: DaemonStatus
}

/** The running daemon and the one connection to it. */
export interface RunningDaemon {
  proc: ChildProcess
  socket: Socket
  settings: DaemonSettings
  startedAt: number
  /** Commands waiting for their answer, by id. */
  pending: Map<number, Deferred.Deferred<DaemonReply>>
}
