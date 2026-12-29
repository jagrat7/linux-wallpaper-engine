import { createContext } from 'react'
import type { MakerSnapshot } from '@wallpaperx/contracts/maker'

/** What this Lovely can draw, for the settings only some versions have. */
export const RendererContext = createContext<Pick<MakerSnapshot, 'canBlendMaterials'>>({
  canBlendMaterials: false,
})
