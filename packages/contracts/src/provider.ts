import { Schema } from 'effect'
import type { WallpaperKind } from './wallpaper'

/** Where the wallpapers in the library come from. See docs/adr/0001-one-provider-interface.md. */
export const PROVIDER_IDS = ['steam', 'wallhaven', 'git', 'local'] as const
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
 * The packages that hold a backend, by the route that installs them. A route
 * without a package here is not offered.
 */
export interface BackendPackages {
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
}

/**
 * What the app needs from a backend's program, read from its help. The help
 * run is also the one that tells whether the program starts, so it runs once.
 * See docs/adr/0014-check-the-programs-users-already-have.md.
 */
export interface BackendRequirements {
  /** The arguments that print the help, such as `['img', '--help']`. `['--help']` when not set. */
  helpArgs?: readonly string[]
  /** Long flags the help must list. A version without one is `unusable`. */
  flags: readonly string[]
  /** Long flags the app passes only where the help lists them, reported in `accepts`. */
  optional?: readonly string[]
  /** The first release that lists every flag, for the message, such as `0.12.0`. */
  since: string
}

/** An outside program that draws wallpapers on a screen, such as `linux-wallpaperengine`. */
export interface Backend {
  /** The command looked up on PATH. */
  command: string
  label: string
  /** How to install it by hand, when the app has no install route on this machine. */
  docsUrl: string
  /** Where the app can install it from. */
  packages: BackendPackages
  /** What its help must list for the app to drive it. Without it, any version is used. */
  requires?: BackendRequirements
  /**
   * Packages that hold another build of the program, or the program it
   * replaced, beyond the `-git` and `-bin` builds of its own packages, such as
   * `swww` for awww. The app does not install over them.
   */
  conflicts?: readonly string[]
}

export const WALLPAPER_ENGINE_BACKEND: Backend = {
  command: 'linux-wallpaperengine',
  label: 'linux-wallpaperengine',
  docsUrl:
    'https://github.com/jagrat7/linux-wallpaper-engine/blob/main/docs/README.md#2-install-linux-wallpaperengine',
  // Debian, Ubuntu and Fedora have no package; the upstream project publishes no binaries
  packages: {
    pacman: 'linux-wallpaperengine-git',
    aur: 'linux-wallpaperengine-git',
    nix: 'linux-wallpaperengine',
  },
  // Every flag the renderer, the playlist runner and the settings pass. Upstream
  // added --playlist on 2025-12-09 and --disable-particles on 2025-12-10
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
    ],
    since: 'built on 2025-12-10',
  },
}

/**
 * Draws still images, one process per screen (`swaybg -o <screen> -i <file>`).
 * Picked over awww and hyprpaper in docs/adr/0010-swaybg-draws-images.md: every
 * distribution the app supports packages it, and it never touches a screen it
 * was not given.
 */
export const IMAGE_BACKEND: Backend = {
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

/** How the app can install a backend, in the order it tries them on Arch. */
export const INSTALL_METHODS = ['pacman', 'aur', 'nix', 'apt', 'dnf'] as const
export type InstallMethod = (typeof INSTALL_METHODS)[number]

/** How the app installs a backend on this machine. */
export interface InstallRoute {
  method: InstallMethod
  /** The program it runs, such as `pacman`, `yay`, `paru`, `nix`, `apt-get` or `dnf`. */
  tool: string
  package: string
  /** Asks for an admin password through polkit (`pkexec`). The app never sees it. */
  elevated: boolean
}

/** What `provider.mutate` does with a provider's backends. */
export const BACKEND_ACTION_KINDS = ['install', 'reinstall', 'cancel'] as const
export interface BackendAction {
  kind: (typeof BACKEND_ACTION_KINDS)[number]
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

/**
 * What `provider.mutate` does with the git repositories the git remote browses.
 * Only the git provider has any; the list is the `gitRepositories` setting. See
 * docs/adr/0012-git-repositories-browse-their-index.md.
 */
export const REPOSITORY_ACTION_KINDS = ['add-repository', 'remove-repository'] as const
export interface RepositoryAction {
  kind: (typeof REPOSITORY_ACTION_KINDS)[number]
  /** `owner/name` on GitHub, or the repository's github.com address. */
  slug: string
}

/** Everything `provider.mutate` does with a provider as a whole. */
export type ProviderAction = BackendAction | FolderAction | RepositoryAction

/** Whether `action` changes the folders a provider reads, rather than its backends. */
export const isFolderAction = (action: ProviderAction): action is FolderAction =>
  FOLDER_ACTION_KINDS.some((kind) => kind === action.kind)

/** Whether `action` changes the repositories a provider reads, rather than its backends. */
export const isRepositoryAction = (action: ProviderAction): action is RepositoryAction =>
  REPOSITORY_ACTION_KINDS.some((kind) => kind === action.kind)

/** The step an install is on, read from what the package manager writes. */
export type InstallPhase =
  | 'starting'
  | 'resolving'
  | 'downloading'
  | 'building'
  | 'installing'
  | 'verifying'

/** An install the app started: the one running, or how the last one ended when it did not succeed. */
export interface BackendInstall {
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
}

/**
 * Where the program on PATH came from:
 * - `pacman`: a package from a pacman repository, such as extra or chaotic-aur.
 * - `aur`: a package no repository has, so it was built here, usually from the AUR, such as `awww-git`.
 * - `apt`, `dnf`: a Debian or Ubuntu package (dpkg), or a Fedora one (rpm).
 * - `nix`: a package in the Nix store, by its store name.
 * - `path`: a file no package manager owns, such as a build copied to `/usr/local/bin`.
 */
export type BackendSource =
  | { kind: 'pacman' | 'aur' | 'apt' | 'dnf' | 'nix'; package: string }
  | { kind: 'path' }

/** Where a backend stands on this machine. */
export interface BackendState {
  /** On PATH and runnable. */
  installed: boolean
  /** Where the program on PATH came from. Set when it is installed. */
  source?: BackendSource
  /** Its version, from the package that holds it. Missing for a file no package owns. */
  version?: string
  /** Why it does not start, when it is installed but broken, such as a missing library. Reinstall fixes it. */
  broken?: string
  /**
   * Why the app cannot drive this version: its help lacks a flag in `requires`.
   * The renderer refuses to start it (`unusable-backend`). Updating fixes it.
   */
  unusable?: string
  /** The flags in `requires.optional` its help lists. Set when it is installed and its help was read. */
  accepts?: string[]
  /** How the app would install it here; set when it is missing, broken or unusable and the app can. */
  route?: InstallRoute
  /** Why the app cannot install it here, when it is missing, broken or unusable and has no route. Link `docsUrl`. */
  unsupported?: string
  /** The install running for it, or the last one that failed or was cancelled. */
  install?: BackendInstall
}

/** The backend each wallpaper kind is drawn with; null until its renderer is chosen. */
export const KIND_BACKENDS: Record<WallpaperKind, Backend | null> = {
  'wallpaper-engine': WALLPAPER_ENGINE_BACKEND,
  image: IMAGE_BACKEND,
  video: null,
}

/** What a provider is, whether or not this version has it yet. */
export interface ProviderDescriptor {
  id: ProviderId
  label: string
  description: string
  /** Has an online catalog to browse and download from. Its remote has the same id. */
  hasRemote: boolean
  /** The wallpaper kinds it gives, which decide the backends it needs. */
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
  git: {
    id: 'git',
    label: 'Git repositories',
    description:
      'Browse wallpaper repositories such as dharmx/walls and download the ones you pick.',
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

/** One backend a provider needs, and where it stands on this machine. */
export interface ProviderBackend extends BackendState {
  kind: WallpaperKind
  /** Null when the backend for this kind is not chosen yet. */
  backend: Backend | null
}

/** One provider as the Providers section in Settings shows it. */
export interface ProviderSnapshot {
  id: ProviderId
  /** Missing when this version does not have the provider yet. */
  built?: { status: ProviderStatus; wallpaperCount: number }
  backends: ProviderBackend[]
}
