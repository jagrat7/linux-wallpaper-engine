import { useRef, useState } from 'react'
import type { PuppetBody } from '@wallpaperx/contracts/puppet'
import type { Point } from '@/lib/puppet-edit'
import { nearest } from './bones'
import type { Lens, PointerHit, ViewportTool } from './puppet-viewport'

/** Picking and dragging the points of a puppet's mesh. */
export function useVertexTool({
  body,
  places = body.vertices.map(({ position }): Point => [position[0], position[1]]),
  edit,
  settle,
  onDoubleClick,
}: {
  body: PuppetBody
  /** Where the points show, when not where the mesh has them. */
  places?: readonly Point[]
  edit: (picked: ReadonlySet<number>, by: Point) => void
  settle: () => void
  onDoubleClick?: (hit: PointerHit) => void
}) {
  const [picked, pick] = useState<ReadonlySet<number>>(new Set())
  const [frame, setFrame] = useState<{ from: Point; to: Point } | null>(null)
  const last = useRef<Point | null>(null)

  const tool: ViewportTool = {
    onDown: ({ at, lens, add }) => {
      const found = nearest(places, at, lens)
      if (found < 0) {
        if (!add) pick(new Set())
        setFrame({ from: at, to: at })
        return
      }
      if (add) {
        const next = new Set(picked)
        if (!next.delete(found)) next.add(found)
        pick(next)
      } else if (!picked.has(found)) pick(new Set([found]))
      last.current = at
    },
    onDrag: ({ at }) => {
      if (frame) {
        setFrame({ ...frame, to: at })
        return
      }
      if (!last.current || picked.size === 0) return
      edit(picked, [at[0] - last.current[0], at[1] - last.current[1]])
      last.current = at
    },
    onUp: ({ add }) => {
      last.current = null
      settle()
      if (!frame) return
      const [low, high] = [Math.min, Math.max].map(
        (end) => [end(frame.from[0], frame.to[0]), end(frame.from[1], frame.to[1])] as const,
      )
      const inside = places.flatMap(([x, y], index) =>
        x >= low[0] && x <= high[0] && y >= low[1] && y <= high[1] ? [index] : [],
      )
      pick(new Set([...(add ? picked : []), ...inside]))
      setFrame(null)
    },
    onDoubleClick,
  }

  const draw = (context: CanvasRenderingContext2D, lens: Lens) => {
    const shown = places.map(lens.onCanvas)
    context.beginPath()
    for (const face of body.faces) {
      face.forEach((vertex, corner) => context[corner ? 'lineTo' : 'moveTo'](...shown[vertex]))
      context.closePath()
    }
    context.strokeStyle = 'rgb(104 207 255 / 0.75)'
    context.lineWidth = 1
    context.stroke()
    // Points too close together to pick only hide the picture
    const [first, second] = body.faces[0] ?? [0, 0]
    const apart = Math.hypot(
      shown[first]?.[0] - shown[second]?.[0],
      shown[first]?.[1] - shown[second]?.[1],
    )
    shown.forEach(([x, y], index) => {
      if (!picked.has(index) && apart < 8) return
      const side = picked.has(index) ? 7 : 4
      context.fillStyle = picked.has(index) ? '#ffd166' : 'white'
      context.fillRect(x - side / 2, y - side / 2, side, side)
      context.strokeStyle = 'rgb(0 0 0 / 0.6)'
      context.strokeRect(x - side / 2, y - side / 2, side, side)
    })
    if (frame) {
      const [from, to] = [lens.onCanvas(frame.from), lens.onCanvas(frame.to)]
      context.fillStyle = 'rgb(104 207 255 / 0.15)'
      context.strokeStyle = 'rgb(104 207 255)'
      context.fillRect(from[0], from[1], to[0] - from[0], to[1] - from[1])
      context.strokeRect(from[0], from[1], to[0] - from[0], to[1] - from[1])
    }
  }
  return { picked, pick, tool, draw }
}
