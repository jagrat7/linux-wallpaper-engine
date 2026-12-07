import { useRef, useState, type PointerEvent } from 'react'
import type { MakerDocument, MakerLayer } from '@wallpaperx/contracts/maker'
import type { MakerChange } from '@/hooks/use-maker-editor'
import {
  coversCanvas,
  layerAt,
  layerBox,
  layerLabel,
  layerReplacing,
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

// How close to a centre line, as a share of the canvas, a dragged layer snaps to it
const SNAP = 0.015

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
 * backdrop drags. A dragged layer snaps to the canvas's centre lines, unless Alt is held. While a
 * caption is dragged, its text follows the pointer, and stays where it was let go until the
 * preview draws it there.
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
  // The canvas's centre lines the dragged layer snapped to
  const [snapped, setSnapped] = useState({ x: false, y: false })
  // Where the preview last drew the moving layer, so only that spot is dimmed while it catches up
  const [drawnAt, setDrawnAt] = useState<readonly [number, number] | null>(null)
  const moving = document.layers.find((layer) => layer.id === (dragging ?? dropped))
  if (!catchingUp) {
    if (dropped !== null) setDropped(null)
    if (moving && (drawnAt?.[0] !== moving.origin[0] || drawnAt[1] !== moving.origin[1])) {
      setDrawnAt(moving.origin)
    }
  }
  const stale =
    catchingUp && moving && drawnAt && !coversCanvas(moving, document)
      ? layerBox({ ...moving, origin: [drawnAt[0], drawnAt[1]] }, document)
      : null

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
    setSnapped({ x: false, y: false })
  }

  const traced = hovered && hovered.id !== selected?.id && !coversCanvas(hovered, document)
  const selectedBox = selected ? layerBox(selected, document) : null
  const backdrop = selected !== null && coversCanvas(selected, document)

  return (
    <div
      className={cn(
        '[container-type:size] absolute inset-0 select-none',
        // The backdrop fills the canvas, so a move cursor over it would read as everywhere
        hovered && !coversCanvas(hovered, document) && 'cursor-move',
        dragging !== null && 'cursor-grabbing',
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
        if (dragging === null) {
          const layer = document.layers.find(({ id }) => id === current.id)
          if (layer) setDrawnAt(layer.origin)
        }
        setDragging(current.id)
        const [x, y] = canvasPoint(event)
        const target: [number, number] = [x + current.offset[0], y + current.offset[1]]
        // Near the canvas's centre lines the layer snaps to them, unless Alt is held
        const snap = {
          x: !event.altKey && Math.abs(target[0] - document.width / 2) < document.width * SNAP,
          y: !event.altKey && Math.abs(target[1] - document.height / 2) < document.height * SNAP,
        }
        if (snap.x) target[0] = document.width / 2
        if (snap.y) target[1] = document.height / 2
        if (snap.x !== snapped.x || snap.y !== snapped.y) setSnapped(snap)
        change((next) => moveLayer(next, current.id, target), { group: `move:${current.id}` })
      }}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onPointerLeave={() => setHovered(null)}
    >
      {/* The frame still shows the layer where it was; blurred, the stand-in reads as the real one */}
      {stale && (
        <div
          className="bg-background/30 pointer-events-none absolute backdrop-blur-[3px]"
          style={asPercent(stale, document)}
        />
      )}
      {dragging !== null && snapped.x && (
        <div className="bg-primary/80 pointer-events-none absolute inset-y-0 left-1/2 w-px" />
      )}
      {dragging !== null && snapped.y && (
        <div className="bg-primary/80 pointer-events-none absolute inset-x-0 top-1/2 h-px" />
      )}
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
          aria-label={`${layerLabel(selected)}: arrow keys move it${document.layers.length > 1 ? ', Delete removes it' : ''}`}
          onKeyDown={(event) => {
            if (
              (event.key === 'Delete' || event.key === 'Backspace') &&
              document.layers.length > 1
            ) {
              event.preventDefault()
              // As in the layer list, the layer under it takes its place, and keeps the keyboard
              const next = layerReplacing(document, selected.id)
              change((current) => removeLayer(current, selected.id), {
                removed: layerLabel(selected),
              })
              if (next) onSelect(next.id)
              return
            }
            const arrow = ARROWS[event.key]
            if (!arrow) return
            event.preventDefault()
            const step = event.shiftKey ? NUDGE.large : NUDGE.small
            // A nudge gets the drag's stand-in too, until the preview draws the layer there
            if (dropped !== selected.id) {
              setDrawnAt(selected.origin)
              setDropped(selected.id)
            }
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
            'pointer-events-none absolute outline-none',
            // The backdrop's frame is the preview's edge, so it shows at any scale
            backdrop
              ? 'border-primary/70 inset-0 rounded-lg border focus-visible:border-2'
              : 'border-primary focus-visible:ring-primary/40 rounded-[2px] border-2 shadow-[0_0_0_1px_rgb(0_0_0/0.35)] focus-visible:ring-4',
            !selected.visible && 'border-dashed opacity-60',
          )}
          style={backdrop ? undefined : asPercent(selectedBox, document)}
        >
          {!backdrop && (dragging === selected.id || dropped === selected.id) && (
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
