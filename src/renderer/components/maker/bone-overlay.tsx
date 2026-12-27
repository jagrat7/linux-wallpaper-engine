import { useState, type PointerEvent } from 'react'
import type { MakerDocument, MakerLayer } from '@wallpaperx/contracts/maker'
import type { MakerChange } from '@/hooks/use-maker-editor'
import {
  addBone,
  canvasToPicture,
  moveBone,
  pictureToCanvas,
  sceneZoom,
  unzoomPoint,
} from '@/lib/maker'
import { cn } from '@/lib/utils'

type Point = [number, number]
type End = 'joint' | 'tip'

interface BoneOverlayProps {
  document: MakerDocument
  layer: MakerLayer & { kind: 'image' }
  /** The picked bone. */
  picked: number | null
  onPick: (bone: number | null) => void
  change: MakerChange
}

// A press that hardly moves picks nothing and draws nothing; in canvas pixels, by its width
const SHORTEST = 0.01

/**
 * A picture's bones over the preview: drag across the picture to place one, or an end of one to
 * move it. The bones show where they rest, as the picture under them moves.
 */
export function BoneOverlay({ document, layer, picked, onPick, change }: BoneOverlayProps) {
  // What is dragged: a new bone from where it was pressed, or an end of one
  const [drag, setDrag] = useState<{ from: Point; to: Point; bone?: number; end?: End } | null>(
    null,
  )
  const bones = layer.skeleton?.bones ?? []
  const { width, height } = document
  const zoom = sceneZoom(document)
  const seen = (point: readonly [number, number]): Point => {
    const [x, y] = pictureToCanvas(document, layer, point)
    return [width / 2 + (x - width / 2) * zoom, height / 2 + (y - height / 2) * zoom]
  }
  const pointed = (event: PointerEvent<SVGSVGElement>): Point => {
    const rect = event.currentTarget.getBoundingClientRect()
    return canvasToPicture(
      document,
      layer,
      unzoomPoint(
        document,
        ((event.clientX - rect.left) / rect.width) * width,
        ((event.clientY - rect.top) / rect.height) * height,
      ),
    )
  }
  const size = width / 100

  return (
    <svg
      aria-label="Bones"
      viewBox={`0 0 ${width} ${height}`}
      className="absolute inset-0 size-full cursor-crosshair touch-none"
      onPointerDown={(event) => {
        if (event.button !== 0) return
        const target = event.target instanceof Element ? event.target.closest('[data-bone]') : null
        const bone = target ? Number(target.getAttribute('data-bone')) : undefined
        const end = target?.getAttribute('data-end')
        onPick(bone ?? null)
        // Pressing along a bone only picks it
        if (bone !== undefined && !end) return
        event.currentTarget.setPointerCapture(event.pointerId)
        const from = pointed(event)
        setDrag({ from, to: from, bone, end: end === 'joint' || end === 'tip' ? end : undefined })
      }}
      onPointerMove={(event) => drag && setDrag({ ...drag, to: pointed(event) })}
      onPointerCancel={() => setDrag(null)}
      onPointerUp={() => {
        if (!drag) return
        const { from, to, bone, end } = drag
        setDrag(null)
        if (bone !== undefined && end) {
          change((current) => moveBone(current, layer.id, bone, end, to))
        } else if (Math.hypot(to[0] - from[0], to[1] - from[1]) > layer.size[0] * SHORTEST) {
          change((current) => addBone(current, layer.id, from, to))
          onPick(Math.max(0, ...bones.map(({ id }) => id)) + 1)
        }
      }}
    >
      {bones.map((bone) => {
        const at = (end: End) => (drag?.bone === bone.id && drag.end === end ? drag.to : bone[end])
        const [joint, tip] = [seen(at('joint')), seen(at('tip'))]
        const isPicked = bone.id === picked
        return (
          <g
            key={bone.id}
            data-bone={bone.id}
            className={cn('cursor-pointer', isPicked ? 'text-primary' : 'text-white')}
          >
            {/* Wide and unseen, so a thin bone is easy to press */}
            <line
              x1={joint[0]}
              y1={joint[1]}
              x2={tip[0]}
              y2={tip[1]}
              stroke="transparent"
              strokeWidth={size * 1.6}
            />
            <line
              x1={joint[0]}
              y1={joint[1]}
              x2={tip[0]}
              y2={tip[1]}
              stroke="currentColor"
              strokeWidth={size * 0.35}
              strokeLinecap="round"
            />
            {(['joint', 'tip'] as const).map((end) => {
              const [x, y] = end === 'joint' ? joint : tip
              return (
                <circle
                  key={end}
                  data-bone={bone.id}
                  data-end={end}
                  cx={x}
                  cy={y}
                  r={end === 'joint' ? size * 0.8 : size * 0.5}
                  fill={end === 'joint' ? 'currentColor' : 'black'}
                  stroke="currentColor"
                  strokeWidth={size * 0.25}
                  className="cursor-move"
                />
              )
            })}
          </g>
        )
      })}
      {drag && drag.bone === undefined && (
        <line
          x1={seen(drag.from)[0]}
          y1={seen(drag.from)[1]}
          x2={seen(drag.to)[0]}
          y2={seen(drag.to)[1]}
          strokeWidth={size * 0.35}
          strokeLinecap="round"
          className="stroke-primary"
        />
      )}
    </svg>
  )
}
