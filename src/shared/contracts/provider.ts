/** Where the wallpapers in the library come from. See docs/adr/0001-one-provider-interface.md. */
export type ProviderId = 'steam' | 'wallhaven' | 'git' | 'local'

export interface ProviderStatus {
  state: 'ready' | 'unavailable'
  /** Why it is unavailable, e.g. "The Steam library folder is missing". */
  message?: string
}
