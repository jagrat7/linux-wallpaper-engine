import { Schema } from 'effect'
import { IDENTITY, invert, multiply, placed, transform, type Matrix } from './matrix'
import type { ModelClip, ModelData } from './mdl-writer'

// Compiles a puppet the way Wallpaper Engine's editor saves it, `models/<name>_puppet.json`, into
// what its compiler makes of one. Fields and rules: docs/re/formats/puppet-source.md.

/** Ten minutes at 60 frames a second. */
const MAX_FRAMES = 36_000

const Vector = Schema.String
const Key = Schema.Struct({
  frame: Schema.Finite,
  value: Schema.Finite,
  step: Schema.optional(Schema.Boolean),
})
// Three lists of keys, or a string or nothing when it does not move
const Channel = Schema.optional(Schema.Unknown)
const PuppetSource = Schema.Struct({
  version: Schema.Literal('PUED0002'),
  materialbasedirectory: Schema.optional(Schema.String),
  puppet: Schema.Struct({
    texture: Schema.String,
    material: Schema.optional(Schema.String),
    vertices: Schema.Array(
      Schema.Struct({
        position: Vector,
        offset: Schema.optional(Vector),
        uvs: Vector,
        indices: Schema.optional(Vector),
        weights: Schema.optional(Vector),
      }),
    ),
    faces: Schema.Array(Schema.Array(Schema.Finite)),
    bones: Schema.Array(
      Schema.Struct({
        id: Schema.optional(Schema.Finite),
        name: Schema.optional(Schema.String),
        origin: Vector,
        angles: Vector,
        parent: Schema.optional(Schema.Finite),
        constraints: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
      }),
    ),
    referencepose: Schema.optional(
      Schema.Array(Schema.Struct({ id: Schema.Finite, transform: Vector })),
    ),
  }),
  animations: Schema.optional(
    Schema.Array(
      Schema.Struct({
        id: Schema.Finite,
        name: Schema.String,
        mode: Schema.Literals(['loop', 'mirror', 'single']),
        fps: Schema.Finite,
        length: Schema.Finite,
        bones: Schema.optional(
          Schema.Array(
            Schema.Struct({
              id: Schema.optional(Schema.Finite),
              origin: Channel,
              angles: Channel,
              scale: Channel,
            }),
          ),
        ),
      }),
    ),
  ),
})
const decode = Schema.decodeUnknownSync(Schema.fromJsonString(PuppetSource))
const isKeys = Schema.is(Schema.Array(Key))

const numbers = (vector: string) => vector.trim().split(/\s+/).map(Number)

/** The value of a list of keys at `frame`: straight from one to the next, or held until it. */
function sample(keys: unknown, frame: number, still: number): number {
  if (!isKeys(keys) || keys.length === 0) return still
  const next = keys.findIndex((key) => key.frame >= frame)
  if (next < 0) return keys[keys.length - 1].value
  const [to, from] = [keys[next], keys[next - 1]]
  if (!from || to.frame === frame) return to.value
  if (to.step) return from.value
  return from.value + ((frame - from.frame) / (to.frame - from.frame)) * (to.value - from.value)
}

export interface CompiledPuppet {
  model: ModelData
  /** The picture, relative to the project folder and without its extension. */
  texture: string
  /** The material JSON the source names, relative to the project folder. */
  material: string
}

/** Throws an error to show when the file is not a puppet's source. */
export function compilePuppet(source: string): CompiledPuppet {
  let parsed: ReturnType<typeof decode>
  try {
    parsed = decode(source)
  } catch {
    throw new Error('That file is not a puppet saved by Wallpaper Engine’s editor')
  }
  const { puppet, animations = [], materialbasedirectory = 'materials/models/' } = parsed

  // Bones are named by id, but hang on each other by place in the list. Where they are is counted
  // from the picture's centre, and the model wants it from the bone above
  const place = new Map(puppet.bones.map(({ id }, index) => [id ?? index, index]))
  const world = puppet.bones.map(({ origin, angles }) => placed(numbers(origin), numbers(angles)))
  const parents = puppet.bones.map(({ parent = -1 }) => parent)
  if (parents.some((parent, index) => parent >= index || parent < -1)) {
    throw new Error('The puppet’s bones are out of order')
  }
  const local = world.map((matrix, index) =>
    parents[index] < 0 ? matrix : multiply(invert(world[parents[index]]), matrix),
  )
  // The pose it is drawn in, when that is not the one it was made in
  const posed = [...local]
  for (const { id, transform: pose } of puppet.referencepose ?? []) {
    const index = place.get(id)
    if (index !== undefined) posed[index] = multiply(numbers(pose), local[index])
  }
  const posedWorld: Matrix[] = []
  for (const [index, matrix] of posed.entries()) {
    posedWorld.push(parents[index] < 0 ? matrix : multiply(posedWorld[parents[index]], matrix))
  }
  const skin = posedWorld.map((matrix, index) => multiply(matrix, invert(world[index])))

  const joints: number[] = []
  const weights: number[] = []
  const positions = puppet.vertices.flatMap((vertex) => {
    const offset = numbers(vertex.offset ?? '0 0 0')
    const point = numbers(vertex.position).map((part, axis) => part + offset[axis])
    const bones = numbers(vertex.indices ?? '0 0 0 0').map((id) => place.get(id) ?? 0)
    const shares = numbers(vertex.weights ?? '1 0 0 0')
    joints.push(...bones)
    weights.push(...shares)
    return [0, 1, 2].map((axis) =>
      shares.reduce(
        (sum, share, slot) =>
          share ? sum + share * transform(skin[bones[slot]] ?? IDENTITY, point)[axis] : sum,
        0,
      ),
    )
  })

  if (animations.some(({ length }) => !(length >= 0 && length <= MAX_FRAMES))) {
    throw new Error('The puppet has an animation that is too long')
  }
  const clips = animations.map(({ id, name, mode, fps, length, bones = [] }): ModelClip => ({
    id,
    name,
    mode,
    fps,
    frames: length,
    tracks: puppet.bones.map((_, index) => {
      const moved = bones.find((bone, order) => place.get(bone.id ?? order) === index)
      const at = (channel: unknown, axis: number, frame: number, still: number) =>
        sample(
          typeof channel === 'object' && channel ? Reflect.get(channel, `c${axis}`) : null,
          frame,
          still,
        )
      const rest = numbers(puppet.bones[index].angles)
      const above = parents[index] < 0 ? null : numbers(puppet.bones[parents[index]].angles)
      return Array.from({ length: length + 1 }, (_frame, frame) => [
        ...[0, 1, 2].map((axis) => local[index][12 + axis] + at(moved?.origin, axis, frame, 0)),
        ...[0, 1, 2].map(
          (axis) => rest[axis] - (above?.[axis] ?? 0) + at(moved?.angles, axis, frame, 0),
        ),
        ...[0, 1, 2].map((axis) => at(moved?.scale, axis, frame, 1)),
      ]).flat()
    }),
  }))

  const texture = puppet.texture.replace(/^(\.\.\/)+/, '')
  const material = `${materialbasedirectory}${puppet.material ?? texture.split('/').at(-1)}.json`
  return {
    texture,
    material,
    model: {
      puppet: true,
      meshes: [
        {
          material,
          positions,
          uvs: puppet.vertices.flatMap(({ uvs }) => numbers(uvs).slice(0, 2)),
          indices: puppet.faces.flat(),
          joints,
          weights,
        },
      ],
      bones: puppet.bones.map(({ name = '', constraints }, index) => ({
        name,
        parent: parents[index],
        matrix: posed[index],
        physics: constraints ? JSON.stringify(constraints) : '',
      })),
      clips,
    },
  }
}
