import { createContext, use } from 'react'
import type { SpaceView } from '@/hooks/use-space-view'

/** Lets a camera's settings move the view, and open its paths in the timeline. */
export interface SpaceEditing {
  view: SpaceView
  timeline: () => void
}
export const SpaceContext = createContext<SpaceEditing | null>(null)
export const useSpace = () => {
  const space = use(SpaceContext)
  if (!space) throw new Error('The 3D view belongs to the editor')
  return space
}
