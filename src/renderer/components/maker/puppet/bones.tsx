import type { PuppetBody } from '@wallpaperx/contracts/puppet'
import type { Matrix } from '@wallpaperx/puppet/matrix'
import type { ModelChain } from '@wallpaperx/puppet/model'
import { boneId } from '@wallpaperx/puppet/skeleton'
import { PickList } from './pick-list'
import type { Point } from '@/lib/puppet-edit'
import { boneCss } from './mesh-view'
import type { Lens } from './puppet-viewport'

export const placeOf = (matrix: Matrix): Point => [matrix[12], matrix[13]]

/** How near a press has to be to something small, in screen pixels. */
const REACH = 12
/** The one of several places nearest to a press, or -1 when none is near. */
export function nearest(places: readonly Point[], at: Point, lens: Lens): number {
  let [found, distance] = [-1, REACH / lens.scale]
  for (const [index, place] of places.entries()) {
    const away = Math.hypot(place[0] - at[0], place[1] - at[1])
    if (away <= distance) [found, distance] = [index, away]
  }
  return found
}

export function drawBones(
  context: CanvasRenderingContext2D,
  lens: Lens,
  {
    world,
    parents,
    picked,
    chains = [],
    arrows = false,
  }: {
    world: readonly Matrix[]
    parents: readonly number[]
    /** The place of the picked bone in the list. */
    picked: number
    chains?: readonly ModelChain[]
    /** Shows which way each bone points. */
    arrows?: boolean
  },
) {
  const chained = new Set(chains.flatMap(({ joints }) => joints.slice(1)))
  const line = (from: Point, to: Point, color: string, width: number) => {
    context.beginPath()
    context.moveTo(...from)
    context.lineTo(...to)
    context.strokeStyle = 'rgb(0 0 0 / 0.55)'
    context.lineWidth = width + 2
    context.stroke()
    context.strokeStyle = color
    context.lineWidth = width
    context.stroke()
  }
  context.lineCap = 'round'
  world.forEach((matrix, index) => {
    const parent = parents[index]
    if (parent < 0) return
    line(
      lens.onCanvas(placeOf(world[parent])),
      lens.onCanvas(placeOf(matrix)),
      chained.has(index) ? '#c9a5ff' : 'white',
      2,
    )
  })
  world.forEach((matrix, index) => {
    const [x, y] = lens.onCanvas(placeOf(matrix))
    if (arrows || index === picked) {
      const angle = Math.atan2(matrix[1], matrix[0])
      line([x, y], [x + Math.cos(angle) * 28, y - Math.sin(angle) * 28], '#ff6b6b', 2)
    }
    context.beginPath()
    context.arc(x, y, index === picked ? 8 : 6, 0, Math.PI * 2)
    context.fillStyle = boneCss(index)
    context.fill()
    context.strokeStyle = index === picked ? 'white' : 'rgb(0 0 0 / 0.7)'
    context.lineWidth = index === picked ? 3 : 2
    context.stroke()
  })
}

/** What chains reach for as diamonds, and the points that pick the side they bend to as rings. */
export function drawControllers(
  context: CanvasRenderingContext2D,
  lens: Lens,
  controllers: readonly { place: Point; kind: number; joint: Point }[],
  picked: number,
) {
  controllers.forEach(({ place, kind, joint }, index) => {
    const [x, y] = lens.onCanvas(place)
    context.strokeStyle = 'white'
    context.lineWidth = 1.5
    if (kind === 1) {
      context.setLineDash([4, 4])
      context.beginPath()
      context.moveTo(x, y)
      context.lineTo(...lens.onCanvas(joint))
      context.stroke()
      context.setLineDash([])
    }
    context.beginPath()
    if (kind === 1) context.arc(x, y, 6, 0, Math.PI * 2)
    else {
      context.moveTo(x, y - 10)
      context.lineTo(x + 10, y)
      context.lineTo(x, y + 10)
      context.lineTo(x - 10, y)
      context.closePath()
    }
    context.fillStyle = index === picked ? '#ffd166' : 'rgb(0 0 0 / 0.6)'
    context.fill()
    context.lineWidth = 2
    context.stroke()
  })
}

/** The bones as a list, each under the one it hangs on. */
export function BoneList({
  body,
  picked,
  onPick,
}: {
  body: PuppetBody
  picked: number | null
  onPick: (id: number) => void
}) {
  const rows: { index: number; depth: number }[] = []
  const add = (parent: number, depth: number) => {
    for (const [index, bone] of body.bones.entries()) {
      if ((bone.parent ?? -1) !== parent) continue
      rows.push({ index, depth })
      add(index, depth + 1)
    }
  }
  add(-1, 0)
  return (
    <PickList
      label="Bones"
      picked={picked}
      onPick={onPick}
      rows={rows.map(({ index, depth }) => ({
        id: boneId(body.bones[index], index),
        name: body.bones[index].name || `Bone ${index + 1}`,
        depth,
        color: boneCss(index),
      }))}
    />
  )
}
