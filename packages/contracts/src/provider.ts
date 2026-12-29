import { Schema } from 'effect'

/** Where the wallpapers in the library come from. See docs/adr/0001-one-provider-interface.md. */
export const PROVIDER_IDS = ['steam', 'wallhaven', 'dharmx', 'bjarneo', 'local', 'theme'] as const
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
 * What the provider service does: take wallpaper `id` out of its provider's
 * library, or change the folders provider `provider` reads.
 */
export type LibraryAction =
  | { kind: 'remove'; id: WallpaperKey }
  | (FolderAction & { provider: ProviderId })

/** What a provider is, whether or not this version has it yet. */
export interface ProviderDescriptor {
  id: ProviderId
  label: string
  description: string
  /** Has an online catalog to browse and download from. Its remote has the same id. */
  hasRemote: boolean
}

const DESCRIPTORS: { [Id in ProviderId]: ProviderDescriptor & { id: Id } } = {
  steam: {
    id: 'steam',
    label: 'Steam Wallpaper Engine',
    description:
      'Wallpapers you subscribe to on the Steam Workshop, and the presets Wallpaper Engine ships with.',
    hasRemote: true,
  },
  wallhaven: {
    id: 'wallhaven',
    label: 'Wallhaven',
    description: 'Search wallhaven.cc and download images into your library.',
    hasRemote: true,
  },
  dharmx: {
    id: 'dharmx',
    label: 'dharmx',
    description: "Browse dharmx's wallpaper collection on GitHub and download the ones you pick.",
    hasRemote: true,
  },
  bjarneo: {
    id: 'bjarneo',
    label: 'bjarneo',
    description:
      "Browse bjarneo's wallpapers, sorted by tone and colour, and download the ones you pick.",
    hasRemote: true,
  },
  local: {
    id: 'local',
    label: 'Local folders',
    description: 'Images in folders you choose on this computer, read where they are.',
    hasRemote: false,
  },
  theme: {
    id: 'theme',
    label: 'Desktop themes',
    description: "The wallpapers your desktop's themes come with, such as Omarchy's.",
    hasRemote: false,
  },
}

/** Every provider, built or not, in the order the app lists them. */
export const PROVIDER_DESCRIPTORS: readonly ProviderDescriptor[] = PROVIDER_IDS.map(
  (id) => DESCRIPTORS[id],
)

/** The descriptor of `id`. */
export const providerDescriptor = (id: ProviderId): ProviderDescriptor => DESCRIPTORS[id]

/** One provider as the Providers section in Settings shows it. */
export interface ProviderSnapshot {
  id: ProviderId
  /** Missing when this version does not have the provider yet. */
  built?: { status: ProviderStatus; wallpaperCount: number }
}
