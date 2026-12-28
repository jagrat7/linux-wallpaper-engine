import { useRef, useState } from 'react'
import type { MakerAnimationEvent, MakerKey } from '@wallpaperx/contracts/maker-animation'

// How far the pointer travels before a press on a key becomes a drag, in screen pixels
const DRAG_THRESHOLD = 3

/** A key on its way from one frame to another. */
export interface KeyDrag {
  from: number
  to: number
}

export function Curve({
  discrete,
  keys,
  events,
  curve,
  length,
  frame,
  seek,
  drag,
  onDrag,
  onDrop,
}: {
  discrete: boolean
  keys: readonly MakerKey[]
  events: readonly MakerAnimationEvent[]
  curve: readonly MakerKey[]
  length: number
  frame: number
  seek: (frame: number) => void
  /** The key being dragged, already at its new frame in `keys` and `curve`. */
  drag: KeyDrag | null
  onDrag: (drag: KeyDrag | null) => void
  onDrop: (drag: KeyDrag) => void
}) {
  const track = useRef<HTMLDivElement>(null)
  const [pressed, setPressed] = useState<{ frame: number; x: number } | null>(null)
  const end = () => {
    setPressed(null)
    onDrag(null)
  }
  const values = keys.map((key) => key.value)
  const low = Math.min(...values)
  const high = Math.max(...values)
  const y = (value: number) => (high === low ? 50 : 88 - (76 * (value - low)) / (high - low))
  const x = (at: number) => (100 * at) / length
  let path = curve.length ? 'M' + Math.min(0, x(curve[0].frame)) + ' ' + y(curve[0].value) : ''
  curve.forEach((key, i) => {
    const prev = curve[i - 1]
    if (!prev) {
      path += ' H' + x(key.frame)
      return
    }
    if (discrete) {
      path += ' H' + x(key.frame) + ' V' + y(key.value)
      return
    }
    const span = x(key.frame - prev.frame)
    path +=
      ' C' +
      [
        x(prev.frame) + span * (prev.linear ? 0 : (prev.outgoing ?? 0.5)),
        y(prev.value),
        x(key.frame) - span * (key.linear ? 0 : (key.incoming ?? 0.5)),
        y(key.value),
        x(key.frame),
        y(key.value),
      ].join(' ')
  })
  // The dragged key keeps its element and its place among the others while it passes them, as a
  // moved element loses the pointer
  const handles = keys
    .map((key) => ({ id: drag?.to === key.frame ? drag.from : key.frame, key }))
    .toSorted((a, b) => a.id - b.id)
  return (
    <div className="relative mx-3 mt-1">
      <div className="text-muted-foreground flex justify-between text-[10px] tabular-nums">
        {[0, 1, 2, 3, 4].map((n) => (
          <span key={n}>{Number(((n * length) / 4).toFixed(2))}</span>
        ))}
      </div>
      <div
        ref={track}
        className="bg-muted/35 has-focus-visible:ring-ring relative h-20 rounded-sm border-y has-focus-visible:ring-1"
      >
        <svg
          className="absolute size-full"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          aria-hidden
        >
          <path
            d="M25 0V100 M50 0V100 M75 0V100 M0 50H100"
            className="stroke-border"
            vectorEffect="non-scaling-stroke"
          />
          {path && (
            <path
              d={curve.at(-1)!.frame < length ? path + ' H100' : path}
              fill="none"
              className="stroke-primary"
              strokeWidth="2"
              vectorEffect="non-scaling-stroke"
            />
          )}
        </svg>
        <div className="bg-foreground absolute inset-y-0 w-px" style={{ left: x(frame) + '%' }} />
        {events
          .filter((event) => event.frame <= length)
          .map((event, i) => (
            <span
              key={i}
              title={event.name}
              className="bg-foreground absolute top-0 size-1.5 -translate-1/2 rounded-full"
              style={{ left: x(event.frame) + '%' }}
            />
          ))}
        <input
          type="range"
          aria-label="Scrub timeline"
          min={0}
          max={length}
          value={frame}
          onChange={(e) => seek(e.target.valueAsNumber)}
          className="absolute size-full cursor-ew-resize opacity-0"
        />
        {handles.map(({ id, key }) => {
          return (
            <button
              type="button"
              key={id}
              aria-label={'Go to keyframe ' + key.frame}
              onClick={() => seek(key.frame)}
              onPointerDown={(event) => {
                if (event.button !== 0) return
                event.currentTarget.setPointerCapture(event.pointerId)
                setPressed({ frame: key.frame, x: event.clientX })
              }}
              onPointerMove={(event) => {
                if (!pressed || !track.current) return
                if (!drag && Math.abs(event.clientX - pressed.x) < DRAG_THRESHOLD) return
                const { width } = track.current.getBoundingClientRect()
                const moved = ((event.clientX - pressed.x) / width) * length
                onDrag({ from: pressed.frame, to: Math.round(pressed.frame + moved) })
              }}
              onPointerUp={() => {
                if (drag) onDrop(drag)
                end()
              }}
              onPointerCancel={end}
              style={{ left: x(key.frame) + '%', top: y(key.value) + '%' }}
              className="absolute flex size-5 -translate-1/2 cursor-ew-resize touch-none items-center justify-center"
            >
              <span
                className={
                  id === (drag?.from ?? frame)
                    ? 'bg-foreground size-2.5 rotate-45'
                    : 'bg-primary size-2 rotate-45'
                }
              />
            </button>
          )
        })}
      </div>
    </div>
  )
}
