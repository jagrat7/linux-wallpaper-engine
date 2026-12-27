import { createContext } from 'react'

interface BoneEditing {
  /** The picture whose bones show on the canvas, to draw and move, and the picked bone. */
  editing: { layerId: number; bone: number | null } | null
  edit: (editing: BoneEditing['editing']) => void
}

/** Which picture's bones are being placed, shared by the canvas and the side panel. */
export const BoneContext = createContext<BoneEditing>({ editing: null, edit: () => {} })
