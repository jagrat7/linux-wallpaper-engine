import type { Fiber } from 'effect'
import type { HostProgram, HostProgramSource, InstallRoute } from '@wallpaperx/contracts/provider'
import type { HostProcess } from '../../utils/host'

/** What `/etc/os-release` says about the distribution. */
export interface OsRelease {
  /** `ID`, such as `arch`, `debian` or `nixos`. */
  id: string
  /** `ID_LIKE`, such as `['arch']` on Omarchy or CachyOS. */
  like: string[]
  /** `PRETTY_NAME` or `NAME`, for messages. */
  name: string
}

/** What the app knows about this machine when it picks how to install a host program. */
export interface HostFacts {
  os: OsRelease
  /** `process.arch`, such as `x64`. */
  arch: string
  /** The commands an install route uses (`ROUTE_TOOLS`) that are on PATH. */
  commands: ReadonlySet<string>
  /** Whether pacman's repositories have the host program's `pacman` package. */
  pacmanHasPackage: boolean
  /** The program on PATH, when there is one: an install then updates it instead of adding another. */
  program?: {
    source: HostProgramSource
    /** It is in the user's own Nix profile (`nix profile`), not a NixOS or Home Manager configuration. */
    inNixProfile: boolean
  }
  /**
   * The packages installed here that hold a build of the host program: its own
   * packages, their `-git` and `-bin` builds, and its `conflicts` (`hostProgramPackageNames`).
   */
  installedPackages: readonly string[]
  /** The host program's pacman and AUR packages that an installed package provides, as `pacman -T` finds them. */
  provided: readonly string[]
  /** The user's default Nix profile was made by `nix-env` (`isNixEnvProfile`), so Nix installs go through `nix-env`. */
  nixEnvProfile?: boolean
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

/** How a host program's `--help` run ended, to tell whether it starts. */
export interface HealthRun {
  /** Set when it could not be started, such as a missing ELF interpreter. */
  errorCode?: string
  code: number | null
  signal: NodeJS.Signals | null
  /** It was stopped for running too long, which means it started. */
  timedOut: boolean
  /** The help it printed, cut to its last `HELP_OUTPUT_LIMIT` characters. */
  stdout: string
  stderr: string
}

/** What one look at the program on PATH found, kept until the file changes. */
export interface ProgramFacts {
  source: HostProgramSource
  version?: string
  /** Why it does not start (`brokenReason`). */
  broken?: string
  /** Why the app cannot drive it (`unusableReason`). */
  unusable?: string
  /** The optional flags its help lists. Missing when the help could not be read. */
  accepts?: string[]
}

/**
 * One build of a host program's program on PATH (`programFile`). What its help run
 * found is kept by this, so a new build, a new file, size or modification
 * time, is run again.
 */
export interface ProgramFile {
  hostProgram: HostProgram
  /** Where it is on PATH, which its help runs from. */
  path: string
  /** `path` with its links followed. */
  file: string
  size: number
  mtimeMs: number
}

/** How the app would install a host program here, or why it cannot. */
export type RouteChoice = { route: InstallRoute } | { unsupported: string }

/** The install running now. */
export interface InstallJob {
  hostProgram: HostProgram
  /** The step running, and its process, which leads its own process group. */
  step?: InstallStep
  child?: HostProcess
  /** The release being found and downloaded, which Cancel interrupts. */
  download?: Fiber.Fiber<unknown, unknown>
  /** Cancel was asked for and the step's processes were signalled. */
  cancelled: boolean
}
