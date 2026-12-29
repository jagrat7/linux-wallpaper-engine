import { createContext } from 'react'
import type { MakerAction } from '@wallpaperx/contracts/maker'

type FileTarget = Extract<MakerAction, { kind: 'addFile' }>['target']

/** Bringing files into the project being edited, for the settings that pick one. */
export const MediaContext = createContext<{
  /** Copies a file into the project and tells its place there, or null when it cannot. */
  importFile: (file: File, target: FileTarget) => Promise<string | null>
  /** Whether the renderer shows people's own pictures and plays sounds in every way. */
  canPlayMedia: boolean
}>({ importFile: async () => null, canPlayMedia: false })
