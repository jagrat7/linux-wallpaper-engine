import { Schema } from 'effect'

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
