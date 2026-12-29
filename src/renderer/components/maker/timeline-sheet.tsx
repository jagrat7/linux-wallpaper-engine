import { useRef, useState } from 'react'
import { Trash2 } from 'lucide-react'
import type { MakerDocument, MakerLayer } from '@wallpaperx/contracts/maker'
import { Button } from '@/components/ui/button'
import type { MakerChange } from '@/hooks/use-maker-editor'
import {
  allowedShift,
  changePicked,
  isPicked,
  movePicked,
  pickedCount,
  removePicked,
  shiftPicked,
  togglePicked,
  type PickedKeys,
} from '@/lib/maker-keys'
import { animationFor, type Channel } from '@/lib/maker-timeline'
import { cn } from '@/lib/utils'

// How far the pointer travels before a press becomes a drag, in screen pixels
const DRAG_THRESHOLD = 3

type Drag =
  | { kind: 'keys'; x: number; by: number }
  | { kind: 'box'; x: number; y: number; toX: number; toY: number; before: PickedKeys }

/** Every animated channel of a layer in a row of its own, to pick, move and change keys of several at once. */
export function TimelineSheet({
  document,
  layer,
  rows,
  frame,
  current,
  change,
  seek,
  select,
}: {
  document: MakerDocument
  layer: MakerLayer
  rows: readonly Channel[]
  frame: number
  /** The id of the channel the rest of the timeline shows. */
  current?: string
  change: MakerChange
  seek: (frame: number) => void
  select: (channel: string) => void
}) {
  const [picked, setPicked] = useState<PickedKeys>({})
  const [drag, setDrag] = useState<Drag | null>(null)
  const area = useRef<HTMLDivElement>(null)
  const sheet = useRef<HTMLElement>(null)
  // Clocks can differ in length, and one ruler in frames fits all of them
  const length = Math.max(1, ...rows.map((row) => animationFor(document, row, false).timing.length))
  const count = pickedCount(picked)
  const moving = drag?.kind === 'keys' ? drag.by : 0

  const edit = (next: (document: MakerDocument) => MakerDocument, after: PickedKeys = picked) => {
    change(next)
    setPicked(after)
  }
  const remove = () => edit((doc) => removePicked(doc, layer.id, picked), {})
  const framesAt = (clientX: number) => {
    const box = area.current?.getBoundingClientRect()
    return box ? ((clientX - box.left) / box.width) * length : 0
  }
  /** The keys inside a box drawn on the sheet, with what was picked before. */
  const boxed = ({ x, y, toX, toY, before }: Extract<Drag, { kind: 'box' }>): PickedKeys => {
    const [from, to] = [framesAt(x), framesAt(toX)].toSorted((a, b) => a - b)
    const [top, bottom] = [y, toY].toSorted((a, b) => a - b)
    const next: Record<string, readonly number[]> = { ...before }
    const lines = area.current?.querySelectorAll<HTMLElement>('[data-channel]') ?? []
    for (const line of lines) {
      const box = line.getBoundingClientRect()
      const row = rows.find(({ id }) => id === line.dataset.channel)
      if (!row || box.bottom < top || box.top > bottom) continue
      const inside = row.keys.map((key) => key.frame).filter((at) => at >= from && at <= to)
      next[row.id] = [...new Set([...(before[row.id] ?? []), ...inside])]
    }
    return next
  }
  if (!rows.length)
    return <p className="text-muted-foreground p-2">No keyframes on this layer yet.</p>
  return (
    <section
      ref={sheet}
      aria-label="All keyframes"
      tabIndex={-1}
      className="outline-none"
      onKeyDown={(event) => {
        if (event.key === 'Escape') setPicked({})
        if ((event.key !== 'Delete' && event.key !== 'Backspace') || !count) return
        event.preventDefault()
        event.stopPropagation()
        remove()
      }}
    >
      <div className="flex min-h-7 flex-wrap items-center gap-1">
        <span className="text-muted-foreground mr-1">
          {count ? `${count} selected` : 'Click keys, or drag a box around them'}
        </span>
        <Button
          size="xs"
          variant="ghost"
          onClick={() =>
            setPicked(Object.fromEntries(rows.map((row) => [row.id, row.keys.map((k) => k.frame)])))
          }
        >
          Select all
        </Button>
        {count > 0 && (
          <>
            <Button
              size="xs"
              variant="ghost"
              onClick={() =>
                edit((doc) =>
                  changePicked(doc, layer.id, picked, ({ frame, value }) => ({
                    frame,
                    value,
                    linear: true,
                  })),
                )
              }
            >
              Straight
            </Button>
            <Button
              size="xs"
              variant="ghost"
              onClick={() =>
                edit((doc) =>
                  changePicked(doc, layer.id, picked, ({ frame, value }) => ({ frame, value })),
                )
              }
            >
              Smooth
            </Button>
            <Button size="xs" variant="ghost" onClick={remove}>
              <Trash2 />
              Remove
            </Button>
          </>
        )}
      </div>
      <div className="scrollbar-styled grid max-h-48 grid-cols-[9rem_1fr] overflow-y-auto border-y">
        <div className="border-r">
          {rows.map((row) => (
            <button
              key={row.id}
              type="button"
              title={row.label}
              aria-pressed={row.id === current}
              className={cn(
                'block h-6 w-full truncate px-1.5 text-left',
                row.id === current ? 'text-foreground font-medium' : 'text-muted-foreground',
              )}
              onClick={() => select(row.id)}
            >
              {row.label}
            </button>
          ))}
        </div>
        <div
          ref={area}
          className="bg-muted/35 relative mx-3 touch-none"
          onPointerDown={(event) => {
            if (event.button !== 0) return
            event.currentTarget.setPointerCapture(event.pointerId)
            // For Delete and Escape to reach the sheet
            sheet.current?.focus()
            const before = event.shiftKey || event.ctrlKey ? picked : {}
            const { clientX: x, clientY: y } = event
            setPicked(before)
            setDrag({ kind: 'box', x, y, toX: x, toY: y, before })
          }}
          onPointerMove={(event) => {
            if (!drag) return
            if (drag.kind === 'box') {
              const next = { ...drag, toX: event.clientX, toY: event.clientY }
              setDrag(next)
              if (Math.hypot(next.toX - next.x, next.toY - next.y) >= DRAG_THRESHOLD)
                setPicked(boxed(next))
              return
            }
            const travelled = event.clientX - drag.x
            if (!drag.by && Math.abs(travelled) < DRAG_THRESHOLD) return
            const by = framesAt(event.clientX) - framesAt(drag.x)
            setDrag({ ...drag, by: allowedShift(document, rows, picked, by) })
          }}
          onPointerUp={(event) => {
            if (drag?.kind === 'keys' && drag.by)
              edit(
                (doc) => movePicked(doc, layer.id, picked, drag.by),
                shiftPicked(picked, drag.by),
              )
            // A click beside the keys only moves the playhead
            if (drag?.kind === 'box' && Math.abs(drag.toX - drag.x) < DRAG_THRESHOLD)
              seek(Math.max(0, Math.round(framesAt(event.clientX))))
            setDrag(null)
          }}
          onPointerCancel={() => setDrag(null)}
        >
          {rows.map((row) => (
            <div
              key={row.id}
              data-channel={row.id}
              className="relative h-6 border-b last:border-b-0"
            >
              {row.keys.map((key) => {
                const on = isPicked(picked, row.id, key.frame)
                return (
                  <button
                    key={key.frame}
                    type="button"
                    aria-label={`${row.label}, frame ${key.frame}`}
                    aria-pressed={on}
                    className="absolute top-1/2 flex size-5 -translate-1/2 cursor-ew-resize items-center justify-center"
                    style={{ left: (100 * (key.frame + (on ? moving : 0))) / length + '%' }}
                    // The keyboard picks one like the pointer does
                    onKeyDown={(event) => {
                      if (event.key !== 'Enter' && event.key !== ' ') return
                      event.preventDefault()
                      setPicked(togglePicked(picked, row.id, key.frame))
                    }}
                    onPointerDown={(event) => {
                      if (event.button !== 0) return
                      event.stopPropagation()
                      event.currentTarget.focus()
                      area.current?.setPointerCapture(event.pointerId)
                      select(row.id)
                      if (event.shiftKey || event.ctrlKey)
                        return setPicked(togglePicked(picked, row.id, key.frame))
                      if (!on) setPicked({ [row.id]: [key.frame] })
                      setDrag({ kind: 'keys', x: event.clientX, by: 0 })
                    }}
                  >
                    <span
                      className={cn(
                        'size-2 rotate-45',
                        on
                          ? 'bg-foreground outline-foreground outline-1 outline-offset-1'
                          : 'bg-primary',
                      )}
                    />
                  </button>
                )
              })}
            </div>
          ))}
          <div
            className="bg-foreground pointer-events-none absolute inset-y-0 w-px"
            style={{ left: (100 * Math.min(frame, length)) / length + '%' }}
          />
          {drag?.kind === 'box' && area.current && (
            <div
              className="border-primary bg-primary/10 pointer-events-none absolute border"
              style={{
                left: Math.min(drag.x, drag.toX) - area.current.getBoundingClientRect().left,
                top: Math.min(drag.y, drag.toY) - area.current.getBoundingClientRect().top,
                width: Math.abs(drag.toX - drag.x),
                height: Math.abs(drag.toY - drag.y),
              }}
            />
          )}
        </div>
      </div>
    </section>
  )
}
