import { useRef, type PointerEvent } from 'react'
import type { MakerDocument, MakerPath, MakerPathPoint } from '@wallpaperx/contracts/maker'
import { DEFAULT_TIMING } from '@wallpaperx/contracts/maker-animation'
import { pathAt, pathHandles, pathPoint, pathSegments } from '@wallpaperx/maker-path'
import type { MakerChange } from '@/hooks/use-maker-editor'
import { changeLayer, sceneZoom, unzoomPoint } from '@/lib/maker'
import { appendPoint, keyPathPoint, movePathHandle } from '@/lib/maker-paths'
import { cn } from '@/lib/utils'

type Part = 'position' | 'incoming' | 'outgoing'

/** The curve shares its control points, transform and camera with the exported animation. */
export function PathOverlay({
  document,
  path: still,
  change,
  editing,
  index,
  pick,
  seconds,
}: {
  document: MakerDocument
  path: MakerPath
  /** Set while the timeline is open: the path shows as it is then, and dragging a point keys it. */
  seconds?: number
  editing: boolean
  index: number
  pick: (index: number) => void
  change: MakerChange
}) {
  const path =
    seconds === undefined ? still : pathAt(still, seconds, document.timing ?? DEFAULT_TIMING)
  const drag = useRef<{ index: number; part: Part } | null>(null)
  const zoom = sceneZoom(document)
  const { width, height } = document
  const radius = Math.max(width, height) / 110 / zoom
  const at = (event: PointerEvent<SVGSVGElement>): MakerPathPoint['position'] => {
    const rect = event.currentTarget.getBoundingClientRect()
    const local = pathPoint(
      path,
      unzoomPoint(
        document,
        ((event.clientX - rect.left) * width) / rect.width,
        ((event.clientY - rect.top) * height) / rect.height,
      ),
      true,
    )
    return [Math.round(local[0]), Math.round(local[1])]
  }
  const changePath = (edit: (current: MakerPath) => MakerPath, group: string) =>
    change(
      (current) =>
        changeLayer(current, path.id, (item) => (item.kind === 'path' ? edit(item) : item)),
      { group },
    )
  const draw = pathSegments(path)
    .map(
      ([a, b, c, d], i) =>
        `${i === 0 ? 'M' + a.join(' ') : ''} C${b.join(' ')} ${c.join(' ')} ${d.join(' ')}`,
    )
    .join(' ')
  const selected = path.points[index] ?? path.points[0]
  const [x, y] = pathPoint(path, selected.position)
  const handles = pathHandles(path, index)
  return (
    <svg
      aria-label="Motion path"
      viewBox={`0 0 ${width} ${height}`}
      className={cn(
        'absolute inset-0 size-full touch-none',
        editing ? 'cursor-crosshair' : 'pointer-events-none',
      )}
      onPointerDown={(event) => {
        if (!editing || event.button !== 0) return
        const target = event.target instanceof SVGElement ? event.target.dataset : {}
        const part = target.part
        if (part === 'position' || part === 'incoming' || part === 'outgoing') {
          const index = Number(target.index)
          pick(index)
          drag.current = { index, part }
        } else {
          if (path.points.length >= 512 || seconds !== undefined) return
          const position = at(event)
          const index = path.points.length
          changePath((item) => appendPoint(item, position), `point:${path.id}:${index}`)
          pick(index)
          drag.current = { index, part: 'position' }
        }
        event.currentTarget.setPointerCapture(event.pointerId)
      }}
      onPointerMove={(event) => {
        if (!drag.current || !editing) return
        const { index, part } = drag.current
        const position = at(event)
        changePath((item) => {
          const point = (seconds === undefined ? item : path).points[index]
          if (!point) return item
          const offset: MakerPathPoint['position'] = [
            position[0] - point.position[0],
            position[1] - point.position[1],
          ]
          if (seconds !== undefined)
            return keyPathPoint(item, index, part, part === 'position' ? position : offset, seconds)
          if (part !== 'position') return movePathHandle(item, index, part, offset)
          return { ...item, points: item.points.toSpliced(index, 1, { ...point, position }) }
        }, `point:${path.id}:${index}`)
      }}
      onLostPointerCapture={() => {
        drag.current = null
      }}
      onPointerUp={() => {
        drag.current = null
      }}
      onPointerCancel={() => {
        drag.current = null
      }}
    >
      <g
        transform={`translate(${width / 2} ${height / 2}) scale(${zoom}) translate(${-width / 2} ${-height / 2})`}
      >
        <path
          d={draw}
          stroke="#0009"
          strokeWidth={4}
          vectorEffect="non-scaling-stroke"
          fill="none"
        />
        <path
          d={draw}
          stroke="white"
          strokeWidth={2}
          vectorEffect="non-scaling-stroke"
          fill="none"
        />
        {editing &&
          selected.mode !== 'Corner' &&
          // The timeline keys the handles that were set by hand; automatic ones follow the points
          (seconds === undefined || selected.mode !== 'Auto') &&
          (['incoming', 'outgoing'] as const).map((part) => {
            if (
              !path.closed &&
              (part === 'incoming' ? index === 0 : index === path.points.length - 1)
            )
              return null
            const [dx, dy] = handles[part]
            const [hx, hy] = pathPoint(path, [selected.position[0] + dx, selected.position[1] + dy])
            return (
              <g key={part}>
                <line
                  x1={x}
                  y1={y}
                  x2={hx}
                  y2={hy}
                  stroke="currentColor"
                  strokeDasharray="3 2"
                  strokeWidth={1.5}
                  vectorEffect="non-scaling-stroke"
                />
                <rect
                  data-index={index}
                  data-part={part}
                  x={hx - radius * 0.8}
                  y={hy - radius * 0.8}
                  width={radius * 1.6}
                  height={radius * 1.6}
                  className="fill-background stroke-primary cursor-grab"
                  vectorEffect="non-scaling-stroke"
                  strokeWidth={2}
                >
                  <title>{part === 'incoming' ? 'Incoming handle' : 'Outgoing handle'}</title>
                </rect>
              </g>
            )
          })}
        {path.points.map((point, i) => {
          const [x, y] = pathPoint(path, point.position)
          return (
            <circle
              key={point.id}
              data-index={i}
              data-part="position"
              cx={x}
              cy={y}
              r={radius}
              className={cn(
                'stroke-foreground cursor-move',
                i === index && editing ? 'fill-primary' : 'fill-background',
              )}
              vectorEffect="non-scaling-stroke"
              strokeWidth={2}
            >
              <title>Point {i + 1}</title>
            </circle>
          )
        })}
      </g>
    </svg>
  )
}
