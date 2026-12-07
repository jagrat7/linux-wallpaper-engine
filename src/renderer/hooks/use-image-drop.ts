import { useState, type DragEvent } from 'react'

const carriesFiles = (event: DragEvent) => event.dataTransfer.types.includes('Files')

/**
 * Lets an element take a picture dropped from a file manager. Spread `dropProps` on the element;
 * `dragging` is true while files are held over it. `onFile` gets the first dropped file.
 */
export function useImageDrop(onFile: (file: File) => void) {
  const [dragging, setDragging] = useState(false)

  const dropProps = {
    onDragOver: (event: DragEvent) => {
      if (!carriesFiles(event)) return
      event.preventDefault()
      event.dataTransfer.dropEffect = 'copy'
      setDragging(true)
    },
    onDragLeave: (event: DragEvent) => {
      // Moving onto a child fires a leave on the parent; only leaving the element counts
      const to = event.relatedTarget
      if (to instanceof Node && event.currentTarget.contains(to)) return
      setDragging(false)
    },
    onDrop: (event: DragEvent) => {
      if (!carriesFiles(event)) return
      event.preventDefault()
      setDragging(false)
      const file = event.dataTransfer.files[0]
      if (file) onFile(file)
    },
  }

  return { dragging, dropProps }
}
