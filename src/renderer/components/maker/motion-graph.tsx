import { useRef, useState, type PointerEvent } from 'react'
import { Flag, TriangleAlert } from 'lucide-react'
import type { MakerMachine, MakerState, MakerTransition } from '@wallpaperx/contracts/maker-motion'
import type { Selection } from '@/lib/maker-motion'
import { cn } from '@/lib/utils'

const NODE = { width: 160, height: 64 }
/** Where a new transition is dragged from: the upper dot for a request, the lower for the end. */
const PORTS = { request: 22, end: 46 } as const
type Port = keyof typeof PORTS

interface MotionGraphProps {
  machine: MakerMachine
  selected: Selection | null
  /** States and transitions with something to put right. */
  flawed: ReadonlySet<string>
  onSelect: (selection: Selection | null) => void
  onMove: (state: number, place: [number, number]) => void
  onConnect: (from: number, to: number, when: Port) => void
}

type Drag =
  | { kind: 'pan'; x: number; y: number }
  | { kind: 'state'; id: number; x: number; y: number }
  | { kind: 'link'; from: number; when: Port; at: [number, number] }

const curve = (x1: number, y1: number, x2: number, y2: number) => {
  const bend = Math.max(40, Math.abs(x2 - x1) / 2)
  return `M${x1} ${y1} C${x1 + bend} ${y1} ${x2 - bend} ${y2} ${x2} ${y2}`
}

/** The states of a machine and the ways between them, to drag about and link. */
export function MotionGraph({
  machine,
  selected,
  flawed,
  onSelect,
  onMove,
  onConnect,
}: MotionGraphProps) {
  const svg = useRef<SVGSVGElement>(null)
  const [view, setView] = useState({ x: 0, y: 0, zoom: 1 })
  const [drag, setDrag] = useState<Drag | null>(null)
  const initial = machine.targets.find(({ id }) => id === machine.initial)?.entry

  const pointAt = (event: PointerEvent): [number, number] => {
    const rect = svg.current?.getBoundingClientRect() ?? { left: 0, top: 0 }
    return [
      (event.clientX - rect.left) / view.zoom - view.x,
      (event.clientY - rect.top) / view.zoom - view.y,
    ]
  }
  const stateAt = ([x, y]: [number, number]) =>
    machine.states.findLast(
      ({ place }) =>
        x >= place[0] && x <= place[0] + NODE.width && y >= place[1] && y <= place[1] + NODE.height,
    )
  const begin = (event: PointerEvent, next: Drag) => {
    if (event.button !== 0) return
    event.stopPropagation()
    svg.current?.setPointerCapture(event.pointerId)
    setDrag(next)
  }

  const line = (way: MakerTransition, from: MakerState, to: MakerState) => {
    const port = PORTS[way.target === undefined ? 'end' : 'request']
    const [x1, y1] = [from.place[0] + NODE.width, from.place[1] + port]
    if (from === to)
      return `M${x1} ${y1} c34 0 34 ${NODE.height + 22 - port} 0 ${NODE.height + 22 - port} h${-NODE.width} c-34 0 -34 ${-(NODE.height / 2 + 22)} 0 ${-(NODE.height / 2 + 22)}`
    // Several between the same two states lie beside each other
    const same = machine.transitions.filter((t) => t.to === way.to && t.from.includes(from.id))
    return curve(x1, y1, to.place[0], to.place[1] + NODE.height / 2 + same.indexOf(way) * 9 - 4)
  }

  return (
    <svg
      ref={svg}
      role="group"
      aria-label={`States of ${machine.name}`}
      className="bg-muted/30 size-full touch-none select-none"
      onPointerDown={(event) => {
        onSelect(null)
        begin(event, { kind: 'pan', x: event.clientX, y: event.clientY })
      }}
      onPointerMove={(event) => {
        if (!drag) return
        if (drag.kind === 'pan') {
          const [dx, dy] = [event.clientX - drag.x, event.clientY - drag.y]
          setView({ ...view, x: view.x + dx / view.zoom, y: view.y + dy / view.zoom })
          setDrag({ ...drag, x: event.clientX, y: event.clientY })
        } else if (drag.kind === 'state') {
          const [x, y] = pointAt(event)
          onMove(drag.id, [Math.round(x - drag.x), Math.round(y - drag.y)])
        } else setDrag({ ...drag, at: pointAt(event) })
      }}
      onPointerUp={(event) => {
        if (drag?.kind === 'link') {
          const to = stateAt(pointAt(event))
          if (to) onConnect(drag.from, to.id, drag.when)
        }
        setDrag(null)
      }}
      onPointerCancel={() => setDrag(null)}
      onWheel={(event) => {
        const rect = event.currentTarget.getBoundingClientRect()
        const [x, y] = [event.clientX - rect.left, event.clientY - rect.top]
        const zoom = Math.min(2, Math.max(0.3, view.zoom * (event.deltaY < 0 ? 1.1 : 1 / 1.1)))
        setView({
          zoom,
          x: view.x + x / zoom - x / view.zoom,
          y: view.y + y / zoom - y / view.zoom,
        })
      }}
    >
      <defs>
        <marker
          id="motion-arrow"
          viewBox="0 0 8 8"
          refX="7"
          refY="4"
          markerWidth="7"
          markerHeight="7"
          orient="auto"
        >
          <path d="M0 0 8 4 0 8z" fill="context-stroke" />
        </marker>
      </defs>
      <g transform={`scale(${view.zoom}) translate(${view.x} ${view.y})`}>
        {machine.transitions.flatMap((way) =>
          way.from.map((id) => {
            const from = machine.states.find((state) => state.id === id)
            const to = machine.states.find((state) => state.id === way.to)
            if (!from || !to) return null
            const picked = selected?.kind === 'transition' && selected.id === way.id
            const path = line(way, from, to)
            return (
              <g key={`${way.id}:${id}`}>
                <path
                  d={path}
                  fill="none"
                  markerEnd="url(#motion-arrow)"
                  className={cn(
                    'stroke-2',
                    picked
                      ? 'stroke-primary'
                      : flawed.has(`transition:${way.id}`)
                        ? 'stroke-destructive'
                        : 'stroke-muted-foreground',
                  )}
                  // What follows by itself is dashed; what a script asks for is not
                  strokeDasharray={way.target === undefined ? '6 5' : undefined}
                />
                <path
                  d={path}
                  fill="none"
                  stroke="transparent"
                  strokeWidth={14}
                  role="button"
                  tabIndex={0}
                  aria-pressed={picked}
                  aria-label={`${from.name} to ${to.name}${way.target === undefined ? ' at the end' : ''}`}
                  className="focus-visible:stroke-primary/30 cursor-pointer outline-none"
                  onPointerDown={(event) => {
                    event.stopPropagation()
                    onSelect({ kind: 'transition', id: way.id })
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') onSelect({ kind: 'transition', id: way.id })
                  }}
                />
              </g>
            )
          }),
        )}
        {machine.states.map((state) => {
          const picked = selected?.kind === 'state' && selected.id === state.id
          const [x, y] = state.place
          const names = machine.targets.filter(({ entry }) => entry === state.id)
          return (
            <g key={state.id} transform={`translate(${x} ${y})`}>
              <foreignObject width={NODE.width} height={NODE.height}>
                <button
                  type="button"
                  aria-pressed={picked}
                  className={cn(
                    'bg-background flex size-full cursor-grab flex-col items-start justify-center gap-0.5 rounded-md border px-3 text-left text-xs outline-none',
                    'focus-visible:border-primary',
                    picked ? 'border-primary border-2' : 'border-border',
                  )}
                  onPointerDown={(event) => {
                    onSelect({ kind: 'state', id: state.id })
                    const [px, py] = pointAt(event)
                    begin(event, { kind: 'state', id: state.id, x: px - x, y: py - y })
                  }}
                  onFocus={() => onSelect({ kind: 'state', id: state.id })}
                >
                  <span className="flex w-full items-center gap-1 font-medium">
                    {state.id === initial && (
                      <Flag className="size-3 shrink-0" aria-label="First" />
                    )}
                    <span className="truncate">{state.name}</span>
                    {flawed.has(`state:${state.id}`) && (
                      <TriangleAlert className="text-destructive ml-auto size-3 shrink-0" />
                    )}
                  </span>
                  <span className="text-muted-foreground w-full truncate">
                    {names.length > 0
                      ? names.map(({ name }) => name).join(', ')
                      : 'Reached by itself'}
                  </span>
                </button>
              </foreignObject>
              {(['request', 'end'] as const).map((when) => (
                <circle
                  key={when}
                  cx={NODE.width}
                  cy={PORTS[when]}
                  r={6}
                  className={cn(
                    'stroke-background cursor-crosshair stroke-2',
                    when === 'request' ? 'fill-primary' : 'fill-muted-foreground',
                  )}
                  onPointerDown={(event) =>
                    begin(event, { kind: 'link', from: state.id, when, at: pointAt(event) })
                  }
                >
                  <title>
                    {when === 'request'
                      ? 'Drag to a state scripts can ask for from here'
                      : 'Drag to the state that follows when this one ends'}
                  </title>
                </circle>
              ))}
            </g>
          )
        })}
        {drag?.kind === 'link' &&
          machine.states
            .filter(({ id }) => id === drag.from)
            .map(({ id, place }) => (
              <path
                key={id}
                d={curve(place[0] + NODE.width, place[1] + PORTS[drag.when], ...drag.at)}
                fill="none"
                className="stroke-primary pointer-events-none stroke-2"
                markerEnd="url(#motion-arrow)"
              />
            ))}
      </g>
    </svg>
  )
}
