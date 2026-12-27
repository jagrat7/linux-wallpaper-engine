import { invert, multiply, placed, IDENTITY, type Matrix } from './matrix'
import type { ModelChain, ModelClip, ModelData } from './model'
import { anglesOf, skinPoint, worldOf } from './skeleton'

// A compiled puppet at one frame of a clip, the way the renderer draws it
// (Render/Objects/PuppetModel.cpp). What moves by itself, springs, gravity and ropes, stands still.

export interface PuppetPose {
  /** Where each bone and each controller is, from the picture's centre. */
  world: Matrix[]
  controllers: Matrix[]
  /** Three numbers per vertex. */
  positions: Float32Array
  /** How opaque each vertex is. */
  alphas: Float32Array
  /** The parts of the mesh from back to front. */
  order: number[]
}

type Point = readonly [number, number]
const placeOf = (matrix: ArrayLike<number>): Point => [matrix[12], matrix[13]]
const apart = (a: Point, b: Point) => Math.hypot(b[0] - a[0], b[1] - a[1])
const towards = (from: Point, to: Point): Point => {
  const length = apart(from, to)
  return length > 1e-6 ? [(to[0] - from[0]) / length, (to[1] - from[1]) / length] : [0, 1]
}

/** Turns what points along `from` until it points along `to`, and puts it at `place`. */
function aim(matrix: Matrix, from: Point, to: Point, place: Point): Matrix {
  const angle = Math.atan2(from[0] * to[1] - from[1] * to[0], from[0] * to[0] + from[1] * to[1])
  const turned = multiply(placed([0, 0, 0], [0, 0, angle]), [...matrix.slice(0, 12), 0, 0, 0, 1])
  return [...turned.slice(0, 12), place[0], place[1], matrix[14], 1]
}

function limitsOf(physics = ''): [number, number] | null {
  if (!physics) return null
  const settings = JSON.parse(physics)
  if (!settings.ikce) return null
  return [settings.ikrminl ?? -Math.PI, settings.ikrmaxl ?? Math.PI]
}

/** Bends a chain so its end reaches `target`: FABRIK, ten rounds. `pole` picks the side. */
function reach(
  chain: ModelChain,
  model: ModelData,
  target: Matrix,
  pole: Point | null,
  world: Matrix[],
) {
  const { joints } = chain
  const places: Point[] = joints.map((joint) => placeOf(world[joint]))
  const before = [...places]
  const lengths = places.map((place, index) => (index ? apart(places[index - 1], place) : 0))
  const goal = placeOf(target)
  const [root] = places
  const distance = apart(root, goal)
  if (distance < 1e-5) return
  const direction = towards(root, goal)
  const limits = joints.map((joint) => limitsOf(model.bones?.[joint].physics))
  const straighten = () => {
    places[0] = root
    for (let index = 1; index < places.length; index++) {
      let next = towards(places[index - 1], places[index])
      const limit = index > 1 ? limits[index - 1] : null
      if (limit) {
        const last = towards(places[index - 2], places[index - 1])
        const angle = Math.atan2(
          last[0] * next[1] - last[1] * next[0],
          last[0] * next[0] + last[1] * next[1],
        )
        const kept = Math.min(limit[1], Math.max(limit[0], angle)) - angle
        const [cos, sin] = [Math.cos(kept), Math.sin(kept)]
        next = [cos * next[0] - sin * next[1], sin * next[0] + cos * next[1]]
      }
      places[index] = [
        places[index - 1][0] + next[0] * lengths[index],
        places[index - 1][1] + next[1] * lengths[index],
      ]
    }
  }
  if (distance >= lengths.reduce((sum, length) => sum + length, 0)) {
    for (let index = 1; index < places.length; index++) {
      places[index] = [
        places[index - 1][0] + direction[0] * lengths[index],
        places[index - 1][1] + direction[1] * lengths[index],
      ]
    }
    straighten()
  } else {
    const away = pole && [pole[0] - goal[0], pole[1] - goal[1]]
    const along = away ? away[0] * direction[0] + away[1] * direction[1] : 0
    const across: Point = away
      ? [away[0] - direction[0] * along, away[1] - direction[1] * along]
      : [0, 0]
    const size = Math.hypot(...across)
    const side: Point = size > 0.1 ? [across[0] / size, across[1] / size] : [0, 0]
    for (let round = 0; round < 10; round++) {
      places[places.length - 1] = goal
      for (let index = places.length - 1; index > 0; index--) {
        let bend: Point = [
          places[index - 1][0] - places[index][0],
          places[index - 1][1] - places[index][1],
        ]
        const off = bend[0] * side[0] + bend[1] * side[1]
        const push =
          -2 * Math.min(0, off) +
          (index > 1 && Math.abs(off) < 0.01 * lengths[index] ? 0.1 * lengths[index] : 0)
        bend = [bend[0] + side[0] * push, bend[1] + side[1] * push]
        const unit = towards([0, 0], bend)
        places[index - 1] = [
          places[index][0] + unit[0] * lengths[index],
          places[index][1] + unit[1] * lengths[index],
        ]
      }
      straighten()
    }
  }
  const step = (all: Point[], index: number): Point => [
    all[index + 1][0] - all[index][0],
    all[index + 1][1] - all[index][1],
  ]
  for (let index = 0; index + 1 < places.length; index++) {
    const joint = joints[index]
    world[joint] = aim(world[joint], step(before, index), step(places, index), places[index])
  }
  const end = joints[joints.length - 1]
  world[end] = aim(
    world[end],
    [world[end][0], world[end][1]],
    [target[0], target[1]],
    places[places.length - 1],
  )
}

/** Part of the way from one placing to another. */
function between(from: Matrix, to: Matrix, share: number, placeOnly: boolean): Matrix {
  if (share <= 0) return from
  const mix = (a: number, b: number) => a + (b - a) * share
  const place = [12, 13, 14].map((at) => mix(from[at], to[at]))
  if (placeOnly) return [...from.slice(0, 12), ...place, 1]
  const turn = (m: Matrix) => Math.atan2(m[1], m[0])
  const size = (m: Matrix, axis: number) => Math.hypot(m[axis * 4], m[axis * 4 + 1])
  const swing = Math.atan2(Math.sin(turn(to) - turn(from)), Math.cos(turn(to) - turn(from)))
  const [x, y] = [0, 1].map((axis) => mix(size(from, axis), size(to, axis)))
  const [cos, sin] = [Math.cos(turn(from) + swing * share), Math.sin(turn(from) + swing * share)]
  return [cos * x, sin * x, 0, 0, -sin * y, cos * y, 0, 0, 0, 0, 1, 0, ...place, 1]
}

/** Nine numbers of a track at a frame, as a matrix. */
function keyed(track: ArrayLike<number>, frame: number): Matrix {
  const at = (part: number) => track[frame * 9 + part]
  const matrix = placed([at(0), at(1), at(2)], [at(3), at(4), at(5)])
  return matrix.map((part, index) => (index < 12 ? part * at(6 + Math.floor(index / 4)) : part))
}

/** Each bone after the one it hangs on and after those a rule ties it to. */
function orderOf({ bones = [], rules = [], chains = [] }: ModelData): number[] {
  const order: number[] = []
  const seen = new Set<number>()
  const visit = (bone: number) => {
    if (seen.has(bone)) return
    seen.add(bone)
    if (bones[bone].parent >= 0) visit(bones[bone].parent)
    const placed = [
      bone,
      ...chains.filter(({ joints }) => joints[0] === bone).map(({ joints }) => joints.at(-1)),
    ]
    for (const rule of rules) if (placed.includes(rule.bone)) visit(rule.target)
    order.push(bone)
  }
  bones.forEach((_, bone) => visit(bone))
  return order
}

/** The puppet at a frame of one of its clips, or as it rests. */
export function poseModel(model: ModelData, clip?: ModelClip, frame = 0): PuppetPose {
  const { bones = [], rules = [], chains = [], controllers = [], morphs = [], priorities } = model
  const at = Math.min(clip?.frames ?? 0, Math.max(0, Math.round(frame)))
  const parents = bones.map(({ parent }) => parent)
  const rest = worldOf(
    bones.map(({ matrix }) => Array.from(matrix)),
    parents,
  )
  const local = bones.map(({ matrix }, bone) =>
    clip && !clip.disabled?.[bone] ? keyed(clip.tracks[bone], at) : Array.from(matrix),
  )
  const targets = controllers.map(({ matrix }, index) =>
    clip?.controllers ? keyed(clip.controllers[index], at) : Array.from(matrix),
  )
  const world: Matrix[] = bones.map(() => [...IDENTITY])
  const put = (bone: number) => {
    world[bone] = parents[bone] < 0 ? local[bone] : multiply(world[parents[bone]], local[bone])
  }
  const tie = (bone: number, matrix: Matrix) =>
    rules.reduce(
      (tied, rule, index) =>
        rule.bone === bone
          ? between(tied, world[rule.target], clip?.rules?.[index][at] ?? 0, rule.placeOnly)
          : tied,
      matrix,
    )
  const chained = new Set(chains.flatMap(({ joints }) => joints.slice(1)))
  for (const bone of orderOf(model)) {
    if (chained.has(bone)) continue
    put(bone)
    world[bone] = tie(bone, world[bone])
    const own = chains.filter(({ joints }) => joints[0] === bone)
    for (const { joints } of own) joints.slice(1).forEach(put)
    own.forEach((chain, index) => {
      const end = chain.joints[chain.joints.length - 1]
      const target = controllers.findIndex((one) => one.bone === end && one.kind === 0)
      const pole = controllers.findIndex((one) => one.bone === end && one.kind === 1)
      if (target < 0 || chain.rope) return
      targets[target] = tie(end, targets[target])
      const shared = world[bone]
      reach(chain, model, targets[target], pole < 0 ? null : placeOf(targets[pole]), world)
      // The bone they share turns with the first
      if (index > 0) world[bone] = shared
    })
  }

  const skin = world.map((matrix, bone) => multiply(matrix, invert(rest[bone])))
  const [mesh] = model.meshes
  const count = mesh.positions.length / 3
  const positions = new Float32Array(count * 3)
  const alphas = new Float32Array(count).fill(1)
  const { joints = [], weights = [] } = mesh
  const shapes = (clip?.morphs ?? []).flatMap(({ morph, weights: samples }) =>
    samples[at] > 0 ? [{ shape: morphs[morph], weight: samples[at] }] : [],
  )
  for (let vertex = 0; vertex < count; vertex++) {
    const point = [0, 1, 2].map((axis) => mesh.positions[vertex * 3 + axis])
    for (const { shape, weight } of shapes) {
      const moved = shape.vertices.get(vertex)
      if (!moved) continue
      let share = weight
      if (shape.near) {
        const { bone, axis, start, end } = shape.near
        const [x, y] = skinPoint(skin, point, joints, weights, vertex)
        const away = multiply(invert(world[bone]), [...IDENTITY.slice(0, 12), x, y, 0, 1])
        const far = axis ? away[12] : Math.hypot(away[12], away[13])
        const near = Math.min(1, Math.max(0, (far - start) / (end - start || 1e-6)))
        share *= near * near * (3 - 2 * near)
      }
      for (const axis of [0, 1, 2]) point[axis] += moved[axis] * share
      alphas[vertex] *= 1 + (moved[3] - 1) * share
    }
    positions.set(skinPoint(skin, point, joints, weights, vertex), vertex * 3)
    if (clip?.alphas) {
      let shown = 0
      for (let slot = vertex * 4; slot < vertex * 4 + 4; slot++) {
        shown += weights[slot] * (clip.alphas[joints[slot]]?.[at] ?? 1)
      }
      alphas[vertex] *= Math.min(1, shown)
    }
  }
  const parts = mesh.parts ?? []
  const priority = (part: number) =>
    (priorities?.[parts[part].bone] ?? 0) + (clip?.priorities?.[parts[part].bone]?.[at] ?? 0)
  return {
    world,
    controllers: targets,
    positions,
    alphas,
    order: parts.map((_, part) => part).toSorted((a, b) => priority(a) - priority(b)),
  }
}

/** What a bone's keys must add for it to be at `target`, which counts from the picture's centre. */
export function keysFor(
  target: Matrix,
  parent: Matrix | null,
  rest: { origin: ArrayLike<number>; angles: ArrayLike<number> },
) {
  const local = parent ? multiply(invert(parent), target) : target
  const angles = anglesOf(local)
  return {
    origin: [0, 1, 2].map((axis) => local[12 + axis] - rest.origin[axis]),
    angles: angles.map((angle, axis) => {
      const turn = angle - rest.angles[axis]
      return Math.atan2(Math.sin(turn), Math.cos(turn))
    }),
    scale: [0, 1, 2].map((axis) => Math.hypot(...local.slice(axis * 4, axis * 4 + 3))),
  }
}

/** The points of a puppet that layers can move with, on its picture. */
export function pointsOf(
  { attachments = [], bones = [] }: ModelData,
  { width, height }: { width: number; height: number },
): { name: string; place: [number, number]; angle: number }[] {
  const world = worldOf(
    bones.map(({ matrix }) => Array.from(matrix)),
    bones.map(({ parent }) => parent),
  )
  return attachments.map(({ bone, name, matrix }) => {
    const placed = multiply(world[bone], matrix)
    return {
      name,
      place: [width / 2 + placed[12], height / 2 - placed[13]],
      angle: (-Math.atan2(placed[1], placed[0]) * 180) / Math.PI,
    }
  })
}
