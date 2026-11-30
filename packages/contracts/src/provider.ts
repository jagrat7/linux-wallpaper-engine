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

/** An outside program that draws wallpapers on a screen, such as `linux-wallpaperengine`. */
export interface Backend {
  /** The command looked up on PATH. */
  command: string
  label: string
  /** How to install it, until the app installs it itself (JAG-239). */
  docsUrl: string
}

export const WALLPAPER_ENGINE_BACKEND: Backend = {
  command: 'linux-wallpaperengine',
  label: 'linux-wallpaperengine',
  docsUrl:
    'https://github.com/jagrat7/linux-wallpaper-engine/blob/main/docs/README.md#2-install-linux-wallpaperengine',
}

/** The backend each wallpaper kind is drawn with; null until its renderer is chosen. */
export const KIND_BACKENDS: Record<WallpaperKind, Backend | null> = {
  'wallpaper-engine': WALLPAPER_ENGINE_BACKEND,
  image: null,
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

/** One backend a provider needs, and whether it is on this machine. */
export interface ProviderBackend {
  kind: WallpaperKind
  /** Null when the backend for this kind is not chosen yet. */
  backend: Backend | null
  installed: boolean
}

/** One provider as the Providers page shows it. */
export interface ProviderSnapshot {
  id: ProviderId
  /** Missing when this version does not have the provider yet. */
  built?: { status: ProviderStatus; wallpaperCount: number }
  backends: ProviderBackend[]
}
