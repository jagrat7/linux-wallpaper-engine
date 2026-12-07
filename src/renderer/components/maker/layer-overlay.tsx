import { useRef, useState, type PointerEvent } from 'react'
import type { MakerDocument, MakerLayer } from '@wallpaperx/contracts/maker'
import type { MakerChange } from '@/hooks/use-maker-editor'
import {
  coversCanvas,
  layerAt,
  layerBox,
  layerLabel,
  moveLayer,
  removeLayer,
  type CanvasBox,
} from '@/lib/maker'
import { cn } from '@/lib/utils'
import { DragGhost } from './drag-ghost'

// How far the pointer travels before a press on a layer becomes a drag, in screen pixels
const DRAG_THRESHOLD = 3
const NUDGE = { small: 1, large: 10 }
const ARROWS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
}

interface LayerOverlayProps {
  document: MakerDocument
  selected: MakerLayer | null
  onSelect: (id: number) => void
  change: MakerChange
  /** The preview is still drawing an older version of the document. */
  catchingUp: boolean
}

interface Drag {
  id: number
  startX: number
  startY: number
  /** From the pressed point to the layer's centre, in canvas pixels. */
  offset: [number, number]
  /** A press on a full-canvas picture that was not picked yet only picks it. */
  movable: boolean
}

const asPercent = (box: CanvasBox, document: MakerDocument) => ({
  left: `${(box.left / document.width) * 100}%`,
  top: `${(box.top / document.height) * 100}%`,
  width: `${(box.width / document.width) * 100}%`,
  height: `${(box.height / document.height) * 100}%`,
})

/**
 * Lays the layers over the preview: click one to pick it, drag it to move it, and with the
 * picked one focused, nudge it with the arrow keys (Shift for bigger steps) or remove it with
 * Delete. A picture that fills the canvas is the backdrop: a click picks it, and only a picked
 * backdrop drags. While a caption is dragged, its text follows the pointer, and stays where it
 * was let go until the preview draws it there.
 */
export function LayerOverlay({
  document,
  selected,
  onSelect,
  change,
  catchingUp,
}: LayerOverlayProps) {
  const drag = useRef<Drag | null>(null)
  const handle = useRef<HTMLButtonElement>(null)
  const [hovered, setHovered] = useState<MakerLayer | null>(null)
  const [dragging, setDragging] = useState<number | null>(null)
  // A layer let go of while the preview still draws it where it was
  const [dropped, setDropped] = useState<number | null>(null)
  if (dropped !== null && !catchingUp) setDropped(null)

  // A pointer position as canvas pixels from the top left
  const canvasPoint = (event: PointerEvent<HTMLDivElement>): [number, number] => {
    const rect = event.currentTarget.getBoundingClientRect()
    return [
      ((event.clientX - rect.left) / rect.width) * document.width,
      ((event.clientY - rect.top) / rect.height) * document.height,
    ]
  }

  const movable = (layer: MakerLayer) => layer.id === selected?.id || !coversCanvas(layer, document)

  const endDrag = () => {
    drag.current = null
    if (dragging !== null) setDropped(dragging)
    setDragging(null)
  }

  const traced = hovered && hovered.id !== selected?.id && !coversCanvas(hovered, document)
  const selectedBox = selected ? layerBox(selected, document) : null

  return (
    <div
      className={cn(
        '[container-type:size] absolute inset-0 select-none',
        hovered && movable(hovered) && 'cursor-move',
      )}
      onPointerDown={(event) => {
        if (event.button !== 0) return
        const point = canvasPoint(event)
        const layer = layerAt(document, point[0], point[1])
        if (!layer) return
        onSelect(layer.id)
        // The picked layer takes the keyboard, so arrow keys nudge it straight away
        requestAnimationFrame(() => handle.current?.focus({ preventScroll: true }))
        event.currentTarget.setPointerCapture(event.pointerId)
        drag.current = {
          id: layer.id,
          startX: event.clientX,
          startY: event.clientY,
          offset: [layer.origin[0] - point[0], layer.origin[1] - point[1]],
          movable: movable(layer),
        }
      }}
      onPointerMove={(event) => {
        const current = drag.current
        if (!current) {
          const [x, y] = canvasPoint(event)
          const under = layerAt(document, x, y)
          if (under?.id !== hovered?.id) setHovered(under)
          return
        }
        if (!current.movable) return
        if (
          dragging === null &&
          Math.hypot(event.clientX - current.startX, event.clientY - current.startY) <
            DRAG_THRESHOLD
        ) {
          return
        }
        setDragging(current.id)
        const [x, y] = canvasPoint(event)
        change(
          (next) => moveLayer(next, current.id, [x + current.offset[0], y + current.offset[1]]),
          { group: `move:${current.id}` },
        )
      }}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onPointerLeave={() => setHovered(null)}
    >
      {traced && dragging === null && (
        <div
          className="border-foreground/60 pointer-events-none absolute border border-dashed"
          style={asPercent(layerBox(hovered, document), document)}
        />
      )}
      {selected && selectedBox && (
        <button
          ref={handle}
          type="button"
          aria-label={`${layerLabel(selected)}: arrow keys move it, Delete removes it`}
          onKeyDown={(event) => {
            if (
              (event.key === 'Delete' || event.key === 'Backspace') &&
              document.layers.length > 1
            ) {
              event.preventDefault()
              change((next) => removeLayer(next, selected.id), { removed: layerLabel(selected) })
              return
            }
            const arrow = ARROWS[event.key]
            if (!arrow) return
            event.preventDefault()
            const step = event.shiftKey ? NUDGE.large : NUDGE.small
            change(
              (next) =>
                moveLayer(next, selected.id, [
                  selected.origin[0] + arrow[0] * step,
                  selected.origin[1] + arrow[1] * step,
                ]),
              { group: `nudge:${selected.id}` },
            )
          }}
          className={cn(
            'pointer-events-none absolute rounded-[2px] outline-none',
            coversCanvas(selected, document)
              ? 'border-primary/70 border focus-visible:border-2'
              : 'border-primary focus-visible:ring-primary/40 border-2 shadow-[0_0_0_1px_rgb(0_0_0/0.35)] focus-visible:ring-4',
            !selected.visible && 'border-dashed opacity-60',
          )}
          style={asPercent(selectedBox, document)}
        >
          {(dragging === selected.id || dropped === selected.id) && (
            <DragGhost layer={selected} document={document} />
          )}
          {selected.kind === 'particle' && (
            <span className="bg-primary absolute top-1/2 left-1/2 size-2 -translate-1/2 rounded-full shadow" />
          )}
        </button>
      )}
    </div>
  )
}
