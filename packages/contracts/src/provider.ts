import { Schema } from 'effect'
import type { WallpaperKind } from './wallpaper'

/** Where the wallpapers in the library come from. See docs/adr/0001-one-provider-interface.md. */
export const PROVIDER_IDS = ['steam', 'wallhaven', 'dharmx', 'bjarneo', 'local'] as const
export type ProviderId = (typeof PROVIDER_IDS)[number]

export interface ProviderStatus {
  state: 'ready' | 'unavailable'
  /** Why it is unavailable, e.g. "The Steam library folder is missing". */
  message?: string
}

/**
 * A wallpaper's id across every provider, `<provider>:<id>`, such as `steam:3785631484`.
 * Saved data moves to it with SQLite (docs/adr/0005-sqlite-through-effect-sql.md).
 */
export const WallpaperKey = Schema.TemplateLiteral([
  Schema.Literals(PROVIDER_IDS),
  ':',
  Schema.String,
])
export type WallpaperKey = typeof WallpaperKey.Type

/**
 * The packages that hold a host program, by the route that installs them. A route
 * without a package here is not offered.
 */
export interface HostProgramPackages {
  /** In a pacman repository the machine already has, such as chaotic-aur. */
  pacman?: string
  /** In the AUR, built by an AUR helper (paru or yay). */
  aur?: string
  /** The nixpkgs attribute, installed into the user's Nix profile. */
  nix?: string
  /** In the Debian and Ubuntu archives, installed with apt-get. */
  apt?: string
  /** In the Fedora repositories, installed with dnf. */
  dnf?: string
  /**
   * A GitHub repository, `owner/name`, whose latest release has a ready-to-run
   * x86_64 build, `<command>-<version>-linux-x86_64.tar.gz` with its `.sha256`.
   * The app downloads it into its own folder, with no package manager or password,
   * and runs it ahead of any copy on PATH. Any other route is then never offered.
   */
  release?: string
}

/**
 * What the app needs from a host program's program, read from its help. The help
 * run is also the one that tells whether the program starts, so it runs once.
 * See docs/adr/0014-check-the-programs-users-already-have.md.
 */
export interface HostProgramRequirements {
  /** The arguments that print the help, such as `['img', '--help']`. `['--help']` when not set. */
  helpArgs?: readonly string[]
  /** Long flags the help must list. A version without one is `unusable`. */
  flags: readonly string[]
  /** Optional flags and feature names in the help, reported in `accepts`. */
  optional?: readonly string[]
  /**
   * The first release that lists every flag, for the message, such as `0.12.0`.
   * For a host program the app downloads (`packages.release`), it is also the oldest
   * release this version of the app runs: any older build of that fork is `unusable`.
   */
  since: string
}

/** An outside program that draws wallpapers on a screen, such as `linux-wallpaperengine`. */
export interface HostProgram {
  /** The command looked up on PATH. */
  command: string
  label: string
  /** How to install it by hand, when the app has no install route on this machine. */
  docsUrl: string
  /** Where the app can install it from. */
  packages: HostProgramPackages
  /** What its help must list for the app to drive it. Without it, any version is used. */
  requires?: HostProgramRequirements
  /**
   * Packages that hold another build of the program, or the program it
   * replaced, beyond the `-git` and `-bin` builds of its own packages, such as
   * `swww` for awww. The app does not install over them.
   */
  conflicts?: readonly string[]
  /** The daemon `command` talks to, from the same package, such as `awww-daemon`. Also looked up on PATH. */
  daemon?: string
}

export const WALLPAPER_ENGINE_HOST_PROGRAM: HostProgram = {
  command: 'linux-wallpaperengine',
  label: 'linux-wallpaperengine',
  docsUrl:
    'https://github.com/jagrat7/linux-wallpaper-engine/blob/main/docs/README.md#2-install-linux-wallpaperengine',
  // Our fork, with off-screen previews, camera shake and the maker's fixes that
  // upstream Almamu/linux-wallpaperengine lacks. Its releases bundle their libraries
  packages: { release: 'jagrat7/wallpaperengine' },
  // Every flag the renderer, the playlist runner, the settings and the maker pass.
  // Only the fork's builds list --headless and --frame-stream, so any other build
  // reads as unusable and Update downloads the fork's
  requires: {
    flags: [
      '--screen-root',
      '--window',
      '--bg',
      '--playlist',
      '--scaling',
      '--fps',
      '--no-fullscreen-pause',
      '--volume',
      '--silent',
      '--noautomute',
      '--no-audio-processing',
      '--assets-dir',
      '--disable-mouse',
      '--disable-parallax',
      '--disable-particles',
      '--set-property',
      '--headless',
      '--frame-stream',
    ],
    // The maker's off-screen previews, reported in `accepts` too, edits shown in them live, and
    // checking a model before adding it
    optional: [
      '--headless',
      '--frame-stream',
      '--properties-file',
      '--check-model',
      'wraploop',
      'layer-keyframes',
      'animation-events',
    ],
    // The fork's release this version of the app was released with. The app's
    // release workflow refuses to ship while it is behind the fork's latest
    since: '1.4.0',
  },
}

/**
 * Draws still images, one process per screen (`swaybg -o <screen> -i <file>`).
 * Picked over awww and hyprpaper in docs/adr/0010-swaybg-draws-images.md: every
 * distribution the app supports packages it, and it never touches a screen it
 * was not given.
 */
export const IMAGE_HOST_PROGRAM: HostProgram = {
  command: 'swaybg',
  label: 'swaybg',
  docsUrl: 'https://github.com/swaywm/swaybg#installation',
  packages: {
    pacman: 'swaybg',
    apt: 'swaybg',
    dnf: 'swaybg',
    nix: 'swaybg',
  },
  // Every flag the image renderer passes. swaybg's help has listed all three since
  // 1.0 (2019-04-26), its first release apart from sway; read from its main.c at each tag
  requires: {
    flags: ['--output', '--image', '--mode'],
    since: '1.0',
  },
}

/**
 * Draws still images through one daemon, `awww-daemon`, told what to show by
 * the `awww` client (`awww img -o <screen> <file>`). Has transitions and plays
 * animated GIFs. Packaged in Arch and nixpkgs only, so elsewhere the app links
 * its docs. See docs/adr/0013-pick-the-image-renderer.md.
 */
export const AWWW_HOST_PROGRAM: HostProgram = {
  command: 'awww',
  label: 'awww',
  docsUrl: 'https://codeberg.org/LGFae/awww#installation',
  packages: {
    pacman: 'awww',
    nix: 'awww',
  },
  // Every flag the awww renderer passes to `awww img`. All are in 0.12.0, the first
  // release named awww; `--no-cache` came after 0.12.1, so it is passed only where
  // listed. Read from its client/src/cli.rs at v0.12.0, v0.12.1 and main
  requires: {
    helpArgs: ['img', '--help'],
    flags: ['--namespace', '--outputs', '--resize', '--transition-type'],
    optional: ['--no-cache'],
    since: '0.12.0',
  },
  // awww was swww until 0.12.0, and the app does not drive swww; it never installs awww over it
  conflicts: ['swww'],
  daemon: 'awww-daemon',
}

/** Every renderer, by the host program it runs. */
export const RENDERER_IDS = ['linux-wallpaperengine', 'swaybg', 'awww'] as const
export type RendererId = (typeof RENDERER_IDS)[number]

/** The renderers the user can pick from for still images, best first. */
export const IMAGE_RENDERER_IDS = ['swaybg', 'awww'] as const satisfies readonly RendererId[]
export type ImageRendererId = (typeof IMAGE_RENDERER_IDS)[number]

/** The host program each renderer runs. */
export const RENDERER_HOST_PROGRAMS: Record<RendererId, HostProgram> = {
  'linux-wallpaperengine': WALLPAPER_ENGINE_HOST_PROGRAM,
  swaybg: IMAGE_HOST_PROGRAM,
  awww: AWWW_HOST_PROGRAM,
}

/**
 * The renderers that can draw each kind, best first. Without a choice, the
 * first one that works on this machine draws the kind.
 */
export const KIND_RENDERERS: Record<WallpaperKind, readonly RendererId[]> = {
  'wallpaper-engine': ['linux-wallpaperengine'],
  image: IMAGE_RENDERER_IDS,
  video: [],
}

/** How the app can install a host program, in the order it tries them on Arch. */
export const INSTALL_METHODS = ['release', 'pacman', 'aur', 'nix', 'apt', 'dnf'] as const
export type InstallMethod = (typeof INSTALL_METHODS)[number]

/** How the app installs a host program on this machine. */
export interface InstallRoute {
  method: InstallMethod
  /**
   * The program it runs, such as `pacman`, `yay`, `paru`, `nix`, `apt-get` or `dnf`,
   * or `github` for a release the app downloads itself.
   */
  tool: string
  package: string
  /** Asks for an admin password through polkit (`pkexec`). The app never sees it. */
  elevated: boolean
}

/** What `provider.mutate` does with a provider's host programs. */
export const HOST_PROGRAM_ACTION_KINDS = ['install', 'reinstall', 'cancel'] as const
export interface HostProgramAction {
  kind: (typeof HOST_PROGRAM_ACTION_KINDS)[number]
  /**
   * The renderer whose host program to act on, such as `awww` while swaybg draws
   * images. One of `KIND_RENDERERS` for the provider's kinds. Left out, the
   * action is for the host programs the provider uses now.
   */
  renderer?: RendererId
}

/**
 * What `provider.mutate` does with the folders a provider reads. Only the local
 * provider has any; the list is the `localFolders` setting. Adding a file adds
 * the folder it is in. See docs/adr/0011-local-folders-are-read-in-place.md.
 */
export const FOLDER_ACTION_KINDS = ['add-folder', 'remove-folder'] as const
export interface FolderAction {
  kind: (typeof FOLDER_ACTION_KINDS)[number]
  /** An absolute path, or one that starts with `~`. */
  path: string
}

/** Everything `provider.mutate` does with a provider as a whole. */
export type ProviderAction = HostProgramAction | FolderAction

/**
 * What the provider service does: take wallpaper `id` out of its provider's
 * library, or act on provider `provider` as a whole: its host programs or folders.
 */
export type LibraryAction =
  | { kind: 'remove'; id: WallpaperKey }
  | (ProviderAction & { provider: ProviderId })

/** Whether `action` changes the folders a provider reads, rather than its host programs. */
export const isFolderAction = (action: ProviderAction): action is FolderAction =>
  FOLDER_ACTION_KINDS.some((kind) => kind === action.kind)

/** The step an install is on, read from what the package manager writes. */
export type InstallPhase =
  | 'starting'
  | 'resolving'
  | 'downloading'
  | 'building'
  | 'installing'
  | 'verifying'

/** An install the app started: the one running, or how the last one ended when it did not succeed. */
export interface HostProgramInstall {
  kind: 'install' | 'reinstall'
  route: InstallRoute
  state: 'running' | 'failed' | 'cancelled'
  phase: InstallPhase
  /** How far the phase is, 0 to 1, when the package manager says. */
  progress?: number
  /** The last lines it wrote, newest last. */
  output: string[]
  /** Why it failed. */
  error?: string
  startedAt: number
  /**
   * Cancel can stop it now. False once a step runs as root, which the app cannot
   * signal, while the app checks the host program after its packages are in, and once
   * Cancel was asked for. Set only while it runs.
   */
  cancellable?: boolean
}

/**
 * Where the program on PATH came from:
 * - `pacman`: a package from a pacman repository, such as extra or chaotic-aur.
 * - `aur`: a package no repository has, so it was built here, usually from the AUR, such as `awww-git`.
 * - `apt`, `dnf`: a Debian or Ubuntu package (dpkg), or a Fedora one (rpm).
 * - `nix`: a package in the Nix store, by its store name.
 * - `release`: the build the app downloaded from the GitHub release of `package` (`HostProgramPackages.release`).
 * - `path`: a file no package manager owns, such as a build copied to `/usr/local/bin`.
 */
export type HostProgramSource =
  | { kind: 'pacman' | 'aur' | 'apt' | 'dnf' | 'nix' | 'release'; package: string }
  | { kind: 'path' }

/** Where a host program stands on this machine. */
export interface HostProgramState {
  /** On PATH and runnable. */
  installed: boolean
  /** Where the program on PATH came from. Set when it is installed. */
  source?: HostProgramSource
  /** Its version, from the package that holds it or the program's own `--version`. */
  version?: string
  /** Why it does not start, when it is installed but broken, such as a missing library. Reinstall fixes it. */
  broken?: string
  /**
   * Why the app cannot drive this version: its help lacks a flag in `requires`, or
   * its fork version is older than `requires.since`. The renderer refuses to start
   * it (`unusable-host-program`). Updating fixes it.
   */
  unusable?: string
  /** The entries in `requires.optional` its help lists. Set when it is installed and its help was read. */
  accepts?: string[]
  /** How the app would install it here; set when it is missing, broken or unusable and the app can. */
  route?: InstallRoute
  /** Why the app cannot install it here, when it is missing, broken or unusable and has no route. Link `docsUrl`. */
  unsupported?: string
  /** The install running for it, or the last one that failed or was cancelled. */
  install?: HostProgramInstall
}

/**
 * The host program each wallpaper kind is drawn with by default, the first of
 * `KIND_RENDERERS`; null until a kind has a renderer. What draws a kind now is
 * `KindRenderers.active` in the catalog.
 */
export const KIND_HOST_PROGRAMS: Record<WallpaperKind, HostProgram | null> = {
  'wallpaper-engine': WALLPAPER_ENGINE_HOST_PROGRAM,
  image: IMAGE_HOST_PROGRAM,
  video: null,
}

/** What a provider is, whether or not this version has it yet. */
export interface ProviderDescriptor {
  id: ProviderId
  label: string
  description: string
  /** Has an online catalog to browse and download from. Its remote has the same id. */
  hasRemote: boolean
  /** The wallpaper kinds it gives, which decide the host programs it needs. */
  kinds: readonly WallpaperKind[]
}

const DESCRIPTORS: { [Id in ProviderId]: ProviderDescriptor & { id: Id } } = {
  steam: {
    id: 'steam',
    label: 'Steam Wallpaper Engine',
    description:
      'Wallpapers you subscribe to on the Steam Workshop, and the presets Wallpaper Engine ships with.',
    hasRemote: true,
    kinds: ['wallpaper-engine'],
  },
  wallhaven: {
    id: 'wallhaven',
    label: 'Wallhaven',
    description: 'Search wallhaven.cc and download images into your library.',
    hasRemote: true,
    kinds: ['image'],
  },
  dharmx: {
    id: 'dharmx',
    label: 'dharmx',
    description: "Browse dharmx's wallpaper collection on GitHub and download the ones you pick.",
    hasRemote: true,
    kinds: ['image'],
  },
  bjarneo: {
    id: 'bjarneo',
    label: 'bjarneo',
    description:
      "Browse bjarneo's wallpapers, sorted by tone and colour, and download the ones you pick.",
    hasRemote: true,
    kinds: ['image'],
  },
  local: {
    id: 'local',
    label: 'Local folders',
    description: 'Images in folders you choose on this computer, read where they are.',
    hasRemote: false,
    kinds: ['image'],
  },
}

/** Every provider, built or not, in the order the app lists them. */
export const PROVIDER_DESCRIPTORS: readonly ProviderDescriptor[] = PROVIDER_IDS.map(
  (id) => DESCRIPTORS[id],
)

/** The descriptor of `id`. */
export const providerDescriptor = (id: ProviderId): ProviderDescriptor => DESCRIPTORS[id]

/** One host program a provider needs, and where it stands on this machine. */
export interface ProviderHostProgram extends HostProgramState {
  kind: WallpaperKind
  /** Null when the host program for this kind is not chosen yet. */
  hostProgram: HostProgram | null
}

/**
 * One renderer that can draw a kind, and whether it can work on this machine.
 * Where its host program stands comes from the host program service, as for a provider.
 */
export interface RendererOption extends HostProgramState {
  id: RendererId
  hostProgram: HostProgram
  /** It can draw now: installed, starts, and nothing below blocks it. */
  works: boolean
  /**
   * Why it cannot work on this machine even once installed, such as a desktop
   * without a layer shell. Installing does not help, so the UI offers no Install.
   */
  blocked?: string
  /** It works, with a caveat to show beside it, such as sharing the screens with Wallpaper Engine. */
  warning?: string
}

/**
 * The renderers for one kind that has more than one, as Settings shows the
 * picker: each with whether it works here, the user's choice, and the one in use.
 */
export interface KindRenderers {
  kind: WallpaperKind
  /** Best first, as `KIND_RENDERERS` lists them. */
  options: RendererOption[]
  /** The setting (`imageRenderer` for images). Null picks the first option that works. */
  chosen: RendererId | null
  /**
   * The renderer the next apply uses: the chosen one when it works, else the
   * first that works, else the chosen one (or the first), so the apply says what is missing.
   */
  active: RendererId
  /** Why `active` is not the chosen one, such as "awww is not installed, so swaybg draws images". */
  fallback?: string
}

/** One provider as the Providers section in Settings shows it. */
export interface ProviderSnapshot {
  id: ProviderId
  /** Missing when this version does not have the provider yet. */
  built?: { status: ProviderStatus; wallpaperCount: number }
  hostPrograms: ProviderHostProgram[]
}
