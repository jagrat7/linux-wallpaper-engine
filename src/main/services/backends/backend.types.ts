import type { ChildProcess } from 'node:child_process'
import type { Backend, InstallRoute } from '@wallpaperx/contracts/provider'

/** What `/etc/os-release` says about the distribution. */
export interface OsRelease {
  /** `ID`, such as `arch`, `debian` or `nixos`. */
  id: string
  /** `ID_LIKE`, such as `['arch']` on Omarchy or CachyOS. */
  like: string[]
  /** `PRETTY_NAME` or `NAME`, for messages. */
  name: string
}

/** What the app knows about this machine when it picks how to install a backend. */
export interface HostFacts {
  os: OsRelease
  /** The commands an install route uses (`ROUTE_TOOLS`) that are on PATH. */
  commands: ReadonlySet<string>
  /** Whether pacman's repositories have the backend's `pacman` package. */
  pacmanHasPackage: boolean
}

/** One program an install runs, with its argv. Never through a shell. */
export interface InstallStep {
  file: string
  args: string[]
  /** A failure does not stop the install, such as removing what may not be there. */
  optional?: boolean
}

/** How one step ended. */
export interface StepExit {
  code: number | null
  signal: NodeJS.Signals | null
  /** Set when the program could not be started at all. */
  error?: string
}

/** How a backend's `--help` run ended, to tell whether it starts. */
export interface HealthRun {
  /** Set when it could not be started, such as a missing ELF interpreter. */
  errorCode?: string
  code: number | null
  signal: NodeJS.Signals | null
  /** It was stopped for running too long, which means it started. */
  timedOut: boolean
  stderr: string
}

/** How the app would install a backend here, or why it cannot. */
export type RouteChoice = { route: InstallRoute } | { unsupported: string }

/** The install running now. */
export interface InstallJob {
  backend: Backend
  /** The step's process, while one runs. */
  child?: ChildProcess
  /** Cancel was asked for, so its end counts as cancelled. */
  cancelled: boolean
}
