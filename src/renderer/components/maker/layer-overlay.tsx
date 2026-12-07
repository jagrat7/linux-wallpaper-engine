import { useRef, useState, type PointerEvent } from 'react'
import type { MakerDocument, MakerLayer } from '@wallpaperx/contracts/maker'
import type { MakerChange } from '@/hooks/use-maker-editor'
import { layerAt, layerBox, layerLabel, moveLayer, type CanvasBox } from '@/lib/maker'
import { cn } from '@/lib/utils'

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
}

interface Drag {
  id: number
  pointer: number
  startX: number
  startY: number
  /** From the pressed point to the layer's centre, in canvas pixels. */
  offset: [number, number]
  moving: boolean
}

const asPercent = (box: CanvasBox, document: MakerDocument) => ({
  left: `${(box.left / document.width) * 100}%`,
  top: `${(box.top / document.height) * 100}%`,
  width: `${(box.width / document.width) * 100}%`,
  height: `${(box.height / document.height) * 100}%`,
})

/**
 * Lays the layers over the preview: click one to pick it, drag it to move it, and nudge the
 * picked one with the arrow keys (Shift for bigger steps). The picked layer is outlined; the one
 * under the pointer is traced.
 */
export function LayerOverlay({ document, selected, onSelect, change }: LayerOverlayProps) {
  const drag = useRef<Drag | null>(null)
  const [hovered, setHovered] = useState<number | null>(null)
  const [dragging, setDragging] = useState(false)

  // A pointer position as canvas pixels from the top left
  const canvasPoint = (event: PointerEvent<HTMLDivElement>): [number, number] => {
    const rect = event.currentTarget.getBoundingClientRect()
    return [
      ((event.clientX - rect.left) / rect.width) * document.width,
      ((event.clientY - rect.top) / rect.height) * document.height,
    ]
  }

  const hit = (point: [number, number]) => layerAt(document, point[0], point[1])

  const hoveredLayer =
    hovered === null || hovered === selected?.id
      ? null
      : document.layers.find((layer) => layer.id === hovered)

  return (
    <div
      className={cn('absolute inset-0', hovered !== null && 'cursor-move')}
      onPointerDown={(event) => {
        if (event.button !== 0) return
        const point = canvasPoint(event)
        const layer = hit(point)
        if (!layer) return
        onSelect(layer.id)
        event.currentTarget.setPointerCapture(event.pointerId)
        drag.current = {
          id: layer.id,
          pointer: event.pointerId,
          startX: event.clientX,
          startY: event.clientY,
          offset: [layer.origin[0] - point[0], layer.origin[1] - point[1]],
          moving: false,
        }
      }}
      onPointerMove={(event) => {
        const current = drag.current
        if (!current) {
          setHovered(hit(canvasPoint(event))?.id ?? null)
          return
        }
        if (
          !current.moving &&
          Math.hypot(event.clientX - current.startX, event.clientY - current.startY) <
            DRAG_THRESHOLD
        ) {
          return
        }
        current.moving = true
        setDragging(true)
        const [x, y] = canvasPoint(event)
        change((next) =>
          moveLayer(next, current.id, [x + current.offset[0], y + current.offset[1]]),
        )
      }}
      onPointerUp={() => {
        drag.current = null
        setDragging(false)
      }}
      onPointerCancel={() => {
        drag.current = null
        setDragging(false)
      }}
      onPointerLeave={() => setHovered(null)}
    >
      {hoveredLayer && !dragging && (
        <div
          className="border-foreground/50 pointer-events-none absolute border border-dashed"
          style={asPercent(layerBox(hoveredLayer, document), document)}
        />
      )}
      {selected && (
        <button
          type="button"
          aria-label={`${layerLabel(selected)}: arrow keys move it`}
          onKeyDown={(event) => {
            const arrow = ARROWS[event.key]
            if (!arrow) return
            event.preventDefault()
            const step = event.shiftKey ? NUDGE.large : NUDGE.small
            change((next) =>
              moveLayer(next, selected.id, [
                selected.origin[0] + arrow[0] * step,
                selected.origin[1] + arrow[1] * step,
              ]),
            )
          }}
          className={cn(
            'border-primary focus-visible:ring-primary/40 pointer-events-none absolute rounded-[2px] border-2 shadow-[0_0_0_1px_rgb(0_0_0/0.35)] outline-none focus-visible:ring-4',
            !selected.visible && 'border-dashed opacity-60',
          )}
          style={asPercent(layerBox(selected, document), document)}
        >
          <span className="bg-primary absolute top-1/2 left-1/2 size-2 -translate-1/2 rounded-full shadow" />
        </button>
      )}
    </div>
  )
}
