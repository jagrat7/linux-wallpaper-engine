import type { PuppetBody, PuppetBone } from '@wallpaperx/contracts/puppet'
import { invert, multiply, placed, transform, type Matrix } from './matrix'

/** A puppet's bones where they rest, worked out from where the source puts them. */
export interface RestSkeleton {
  /** The place in the list of the bone with this id. */
  place: ReadonlyMap<number, number>
  parents: number[]
  /** Counted from the picture's centre, before and after the reference pose. */
  bind: Matrix[]
  world: Matrix[]
  /** Counted from the bone each hangs on. */
  bindLocal: Matrix[]
  local: Matrix[]
  /** What the reference pose adds to each bone, on its own. */
  pose: { origin: number[]; angles: number[]; alpha: number }[]
}

export const boneId = (bone: PuppetBone, index: number) => bone.id ?? index

/** The turns about X, Y and Z, in radians, that make a matrix without a scale. */
export const anglesOf = (m: ArrayLike<number>): number[] => {
  const flat = Math.hypot(m[0], m[1])
  return flat > 1e-6
    ? [Math.atan2(m[6], m[10]), Math.atan2(-m[2], flat), Math.atan2(m[1], m[0])]
    : [Math.atan2(-m[9], m[5]), Math.atan2(-m[2], flat), 0]
}

export function restSkeleton({ bones, referencepose = [] }: PuppetBody): RestSkeleton {
  const place = new Map(bones.map((bone, index) => [boneId(bone, index), index]))
  const parents = bones.map(({ parent = -1 }) => parent)
  if (parents.some((parent, index) => parent >= index || parent < -1)) {
    throw new Error('The puppet’s bones are out of order')
  }
  const bind = bones.map(({ origin, angles }) => placed(origin, [...angles]))
  const bindLocal = bind.map((matrix, index) =>
    parents[index] < 0 ? matrix : multiply(invert(bind[parents[index]]), matrix),
  )
  const local = [...bindLocal]
  const pose = bones.map(() => ({ origin: [0, 0, 0], angles: [0, 0, 0], alpha: 1 }))
  for (const { id, transform: moved, alpha } of referencepose) {
    const index = place.get(id)
    if (index === undefined) continue
    local[index] = multiply(bindLocal[index], moved)
    pose[index] = {
      origin: moved.slice(12, 15),
      angles: anglesOf(moved),
      alpha: typeof alpha === 'number' ? alpha : 1,
    }
  }
  return { place, parents, bind, bindLocal, local, world: worldOf(local, parents), pose }
}

/** Bones counted from the picture's centre, from where each is on the one it hangs on. */
export function worldOf(local: readonly Matrix[], parents: readonly number[]): Matrix[] {
  const world: Matrix[] = []
  for (const [index, matrix] of local.entries()) {
    world.push(parents[index] < 0 ? matrix : multiply(world[parents[index]], matrix))
  }
  return world
}

/** A point moved by the four bones that hold it. */
export function skinPoint(
  skin: readonly Matrix[],
  point: readonly number[],
  joints: ArrayLike<number>,
  weights: ArrayLike<number>,
  vertex = 0,
): [number, number, number] {
  let [x, y, z] = [0, 0, 0]
  for (let slot = vertex * 4; slot < vertex * 4 + 4; slot++) {
    const [weight, matrix] = [weights[slot], skin[joints[slot]]]
    if (!weight || !matrix) continue
    const [a, b, c] = transform(matrix, [...point])
    x += weight * a
    y += weight * b
    z += weight * c
  }
  return [x, y, z]
}
