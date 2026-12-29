import { createContext } from 'react'
import type { MakerEffectDefinition } from '@wallpaperx/contracts/maker'

interface OwnEffects {
  /** The effects written in the project or imported into it. */
  effects: readonly MakerEffectDefinition[]
  /**
   * Opens an effect's files to edit. Wallpaper Engine's own are not the project's to change, so
   * one of those is copied first, and the instance on the layer becomes the copy.
   */
  edit: (effect: string, instance: { layerId: number; id: number }) => void
  /** Asks for a new effect's name, or for effects to import. */
  open: (dialog: 'new' | 'import') => void
}

/** The project's own effects, shared by the lists and panels that name effects. */
export const OwnEffectsContext = createContext<OwnEffects>({
  effects: [],
  edit: () => undefined,
  open: () => undefined,
})
