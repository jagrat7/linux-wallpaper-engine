import { createContext } from 'react'
import type { PictureLayer } from '@/lib/maker'

export type PhotoshopLink = NonNullable<PictureLayer['photoshop']>

/** What the side panel can do with a picture that opens a window of its own or takes the service. */
export const PictureContext = createContext<{
  /** Brings changes in the Photoshop file a layer came from over to it. */
  update: (layerId: number, from: PhotoshopLink) => void
}>({ update: () => undefined })
