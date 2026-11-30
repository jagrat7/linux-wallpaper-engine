import type { IProvider } from './provider.interface'
import { steamProvider } from './steam/steam'

export type { IProvider } from './provider.interface'
export { steamProvider } from './steam/steam'

/** Every provider. A static list, read by the wallpaper service; there is no registry service. */
export const PROVIDERS: readonly IProvider[] = [steamProvider]
