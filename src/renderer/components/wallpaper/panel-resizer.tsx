import { useState, type KeyboardEvent, type PointerEvent } from 'react'

const STEP = 16

/** The width dragged for a panel, kept under `storageKey`, or null while it has none. */
export function useSavedWidth(storageKey: string | undefined) {
  const [width, setWidth] = useState(() => {
    try {
      const saved = storageKey ? Number(localStorage.getItem(storageKey)) : 0
      return saved > 0 && Number.isFinite(saved) ? saved : null
    } catch {
      return null
    }
  })

  const save = (next: number | null) => {
    setWidth(next)
    if (!storageKey) return
    try {
      if (next === null) localStorage.removeItem(storageKey)
      else localStorage.setItem(storageKey, String(next))
    } catch {
      // Without storage the width lasts until the page closes
    }
  }

  return { width, setWidth, save }
}

interface PanelResizerProps {
  label: string
  width: number
  min: number
  max: number
  /** On every step of a drag. */
  onResize: (width: number) => void
  /** The width to keep: where a drag or a key left it, or null for the default. */
  onSave: (width: number | null) => void
}

/** The left edge of a panel on the right, dragged or moved with the arrow keys. A double click resets it. */
export function PanelResizer({ label, width, min, max, onResize, onSave }: PanelResizerProps) {
  const [drag, setDrag] = useState<{ x: number; width: number } | null>(null)
  const clamp = (next: number) => Math.round(Math.min(max, Math.max(min, next)))

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    event.currentTarget.setPointerCapture(event.pointerId)
    setDrag({ x: event.clientX, width })
  }
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (drag) onResize(clamp(drag.width + drag.x - event.clientX))
  }
  const onDragEnd = () => {
    if (!drag) return
    setDrag(null)
    // A click alone keeps the default, or a width the window is too narrow for now
    if (width !== drag.width) onSave(width)
  }
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const next = {
      ArrowLeft: width + STEP,
      ArrowRight: width - STEP,
      Home: min,
      End: max,
    }[event.key]
    if (next === undefined) return
    event.preventDefault()
    onSave(clamp(next))
  }

  return (
    <div
      role="separator"
      tabIndex={0}
      aria-label={label}
      aria-orientation="vertical"
      aria-valuenow={width}
      aria-valuemin={min}
      aria-valuemax={max}
      data-dragging={drag ? '' : undefined}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onLostPointerCapture={onDragEnd}
      onDoubleClick={() => onSave(null)}
      onKeyDown={onKeyDown}
      className="hover:after:bg-primary/50 focus-visible:after:bg-ring data-dragging:after:bg-primary absolute inset-y-0 -left-1.5 z-10 w-3 cursor-col-resize touch-none outline-none select-none after:absolute after:inset-y-0 after:left-1.5 after:w-0.5 after:transition-colors"
    />
  )
}
