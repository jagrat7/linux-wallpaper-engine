import { createContext } from 'react'

/** The path being edited on the canvas, and the point picked on it. */
export const PathContext = createContext<{
  editing: boolean
  edit: (id?: number) => void
  index: number
  pick: (index: number) => void
  timeline: () => void
}>({ editing: false, edit: () => {}, index: 0, pick: () => {}, timeline: () => {} })
