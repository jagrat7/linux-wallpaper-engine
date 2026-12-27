import { useRef, useState, type PointerEvent } from 'react'
import type { MakerDocument, MakerLayer } from '@wallpaperx/contracts/maker'
import type { MakerChange } from '@/hooks/use-maker-editor'
import {
  boxAxes,
  cameraDistance,
  coversCanvas,
  firstPose,
  isShownAtStart,
  layerAt,
  layerBox,
  layerDrag,
  layerLabel,
  layerLocked,
  pointOnBox,
  layerReplacing,
  moveLayer,
  removeLayer,
  stepLayer,
  translateLayer,
  unzoomPoint,
  zoomBox,
  type CanvasBox,
} from '@/lib/maker'
import {
  canTransform,
  layerRotation,
  rotateLayer,
  scaleLayer,
  type CanvasTool,
} from '@/lib/maker-layers'
import { cn } from '@/lib/utils'
import { DragGhost } from './drag-ghost'
import { ModelBox } from './model-box'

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
  tool: CanvasTool
  showBox: boolean
  document: MakerDocument
  selected: MakerLayer | null
  onSelect: (id: number) => void
  change: MakerChange
  /** The preview is still drawing an older version of the document. */
  catchingUp: boolean
  /** An edit is not saved yet, so whether the preview shows it may not be known. */
  saving: boolean
}

interface Drag {
  tool: CanvasTool
  original: MakerLayer
  box: CanvasBox
  start: [number, number]
  /** Where the press was on the canvas, in canvas pixels. */
  point: [number, number]
  id: number
  startX: number
  startY: number
  target: ReturnType<typeof layerDrag>
  /** A turned group's layers move along its axes, not the canvas's centre lines. */
  snaps: boolean
  /** A press on a full-canvas picture that was not picked yet only picks it. */
  movable: boolean
}

/** Where a canvas box shows over the preview, which the scene's zoom magnifies about its centre. */
export const asPercent = (canvasBox: CanvasBox, document: MakerDocument) => {
  const box = zoomBox(canvasBox, document)
  const columns = boxAxes(box).flatMap((axis) => [...axis, 0])
  const depth = ((box.depth ?? 0) / document.height) * 100
  const turn = `translateZ(${depth}cqh) matrix3d(${columns.join(',')},0,0,0,1)`
  // The scene's camera looks at the canvas's centre, not the box's
  const x = ((box.left + box.width / 2) / document.width - 0.5) * 100
  const y = ((box.top + box.height / 2) / document.height - 0.5) * 100
  const camera = `translate(${-x}cqw, ${-y}cqh) perspective(${cameraDistance(document) * 100}cqh) translate(${x}cqw, ${y}cqh)`
  return {
    left: `${(box.left / document.width) * 100}%`,
    top: `${(box.top / document.height) * 100}%`,
    width: `${(box.width / document.width) * 100}%`,
    height: `${(box.height / document.height) * 100}%`,
    transform: box.perspective ? `${camera} ${turn}` : turn,
  }
}

/**
 * Lays the layers over the preview: click one to pick it, drag it to move it, and with the
 * picked one focused, nudge it with the arrow keys (Shift for bigger steps) or remove it with
 * Delete. A picture that fills the canvas is the backdrop: a click picks it, and only a picked
 * backdrop drags. A dragged layer snaps to the canvas's centre lines, unless Alt is held. However
 * the picked layer moves, a stand-in shows it in its new place until the preview draws it there.
 */
export function LayerOverlay({
  tool,
  showBox,
  document,
  selected,
  onSelect,
  change,
  catchingUp,
  saving,
}: LayerOverlayProps) {
  const drag = useRef<Drag | null>(null)
  const handle = useRef<HTMLButtonElement>(null)
  const [hovered, setHovered] = useState<MakerLayer | null>(null)
  const [dragging, setDragging] = useState<number | null>(null)
  // The canvas's centre lines the dragged layer snapped to
  const [snapped, setSnapped] = useState({ x: false, y: false })
  // Where the preview last drew the picked layer. However it moved since (a drag, a nudge, typed
  // X/Y, an undo), that spot is veiled and a stand-in shows the layer's new place until it catches up
  const [drawn, setDrawn] = useState<{ id: number; x: number; y: number } | null>(null)
  const [x, y] = selected ? firstPose(selected, document).origin : [0, 0]
  const moved = drawn?.id !== selected?.id || drawn?.x !== x || drawn.y !== y
  if (!saving && !catchingUp && selected && moved) setDrawn({ id: selected.id, x, y })
  const stale =
    catchingUp &&
    selected &&
    drawn?.id === selected.id &&
    moved &&
    !coversCanvas(selected, document)
      ? layerBox(translateLayer(selected, drawn.x - x, drawn.y - y), document)
      : null

  // A pointer position as canvas pixels from the top left, undoing the scene's zoom
  const canvasPoint = (event: PointerEvent<HTMLDivElement>): [number, number] => {
    const rect = event.currentTarget.getBoundingClientRect()
    return unzoomPoint(
      document,
      ((event.clientX - rect.left) / rect.width) * document.width,
      ((event.clientY - rect.top) / rect.height) * document.height,
    )
  }

  const movable = (layer: MakerLayer) => layer.id === selected?.id || !coversCanvas(layer, document)

  const endDrag = () => {
    drag.current = null
    setDragging(null)
    setSnapped({ x: false, y: false })
  }

  const traced =
    showBox && hovered && hovered.id !== selected?.id && !coversCanvas(hovered, document)
  const selectedBox = selected && selected.kind !== 'sound' ? layerBox(selected, document) : null
  const backdrop =
    selected !== null && coversCanvas(selected, document) && tool !== 'scale' && tool !== 'rotate'
  const activeTool = tool === 'rotate' || tool === 'scale'

  return (
    <div
      className={cn(
        '[container-type:size] absolute inset-0 select-none',
        // The backdrop fills the canvas, so a move cursor over it would read as everywhere
        tool === 'move' && hovered && !coversCanvas(hovered, document) && 'cursor-move',
        tool === 'rotate' && 'cursor-crosshair',
        tool === 'scale' && 'cursor-nwse-resize',
        dragging !== null && 'cursor-grabbing',
      )}
      onPointerDown={(event) => {
        if (event.button !== 0) return
        const point = canvasPoint(event)
        const grip = event.target instanceof HTMLElement ? event.target.dataset.grip : null
        const operation = grip === 'scale' || grip === 'rotate' ? grip : tool
        const layer =
          selected && (grip || activeTool) && canTransform(document, selected, operation)
            ? selected
            : layerAt(document, point[0], point[1], selected)
        if (!layer) return
        onSelect(layer.id)
        // The picked layer takes the keyboard, so arrow keys nudge it straight away
        requestAnimationFrame(() => handle.current?.focus({ preventScroll: true }))
        event.currentTarget.setPointerCapture(event.pointerId)
        if (operation === 'select' || !canTransform(document, layer, operation)) return
        const box = layerBox(layer, document)
        drag.current = {
          original: layer,
          box,
          tool: operation,
          start: pointOnBox(box, document, ...point),
          point,
          id: layer.id,
          startX: event.clientX,
          startY: event.clientY,
          target: layerDrag(layer, document, point),
          snaps: !box.parentAxes,
          movable: operation !== 'move' || movable(layer),
        }
      }}
      onPointerMove={(event) => {
        const current = drag.current
        if (!current) {
          const [x, y] = canvasPoint(event)
          const under = layerAt(document, x, y, selected)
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
        if (current.tool === 'rotate' || current.tool === 'scale') {
          const [dx, dy] = pointOnBox(current.box, document, x, y)
          const [sx, sy] = current.start
          if (![dx, dy, sx, sy].every(Number.isFinite)) return
          if (current.tool === 'rotate') {
            const delta = (Math.atan2(sx * dy - sy * dx, sx * dx + sy * dy) * 180) / Math.PI
            const degrees = layerRotation(current.original) + delta
            const step = event.shiftKey ? 15 : 0.1
            change(
              (next) => rotateLayer(next, current.original, Math.round(degrees / step) * step),
              { group: `rotate:${current.id}` },
            )
          } else {
            const factor = Math.hypot(dx, dy) / Math.max(1, Math.hypot(sx, sy))
            const free = event.shiftKey && current.original.kind !== 'model'
            const ax = free && Math.abs(sx) > 1 ? dx / sx : factor
            const ay = free && Math.abs(sy) > 1 ? dy / sy : factor
            change((next) => scaleLayer(next, current.original, ax, ay), {
              group: `scale:${current.id}`,
            })
          }
          return
        }
        // Shift keeps the drag level or upright on the canvas, however the layer's group is turned
        const across =
          Math.abs(event.clientX - current.startX) > Math.abs(event.clientY - current.startY)
        const held = event.shiftKey ? (across ? 1 : 0) : null
        const target = current.target(
          held === 0 ? current.point[0] : x,
          held === 1 ? current.point[1] : y,
        )
        if (!target) return
        // Near the canvas's centre lines the layer snaps to them, unless Alt is held
        const snaps = current.snaps && !event.altKey
        const snap = {
          x:
            snaps && held !== 0 && Math.abs(target[0] - document.width / 2) < document.width * SNAP,
          y:
            snaps &&
            held !== 1 &&
            Math.abs(target[1] - document.height / 2) < document.height * SNAP,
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
          aria-label={
            layerLocked(document, selected)
              ? `${layerLabel(selected)} locked`
              : `${layerLabel(selected)}: arrow keys move it, Delete removes it`
          }
          onKeyDown={(event) => {
            if (event.key === 'Delete' || event.key === 'Backspace') {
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
            change(
              (next) =>
                moveLayer(
                  next,
                  selected.id,
                  stepLayer(selected, document, arrow[0] * step, arrow[1] * step),
                ),
              { group: `nudge:${selected.id}` },
            )
          }}
          className={cn(
            'pointer-events-none absolute outline-none',
            !showBox && 'opacity-0',
            // The backdrop is the whole preview, so it is framed only while it has the keyboard
            backdrop
              ? 'border-primary/70 inset-0 focus-visible:border-2'
              : 'focus-visible:ring-primary/40 rounded-[2px] focus-visible:ring-4',
            !backdrop &&
              selected.kind !== 'model' &&
              'border-primary border-2 shadow-[0_0_0_1px_rgb(0_0_0/0.35)]',
            !isShownAtStart(document, selected) && 'border-dashed opacity-60',
          )}
          style={backdrop ? undefined : asPercent(selectedBox, document)}
        >
          {showBox &&
            !backdrop &&
            canTransform(document, selected, 'scale') &&
            ['top-0 left-0', 'top-0 left-full', 'top-full left-0', 'top-full left-full'].map(
              (corner) => (
                <span
                  key={corner}
                  data-grip="scale"
                  aria-hidden
                  title="Scale · Shift for independent axes"
                  className={cn(
                    'bg-background border-primary pointer-events-auto absolute size-2.5 -translate-1/2 rounded-[2px] border shadow-sm',
                    corner,
                    corner === 'top-0 left-0' || corner === 'top-full left-full'
                      ? 'cursor-nwse-resize'
                      : 'cursor-nesw-resize',
                  )}
                />
              ),
            )}
          {showBox && !backdrop && canTransform(document, selected, 'rotate') && (
            <span className="bg-primary absolute bottom-full left-1/2 h-4 w-px">
              <span
                data-grip="rotate"
                aria-hidden
                title="Rotate · Shift snaps to 15°"
                className="bg-background border-primary pointer-events-auto absolute top-0 left-1/2 size-3 -translate-1/2 cursor-crosshair rounded-full border-2 shadow-sm"
              />
            </span>
          )}
          {selected.kind === 'model' && <ModelBox layer={selected} box={selectedBox} />}
          {stale && <DragGhost layer={selected} document={document} />}
          {(selected.kind === 'particle' ||
            selected.kind === 'group' ||
            selected.kind === 'light') && (
            <span className="bg-primary absolute top-1/2 left-1/2 size-2 -translate-1/2 rounded-full shadow" />
          )}
        </button>
      )}
    </div>
  )
}
