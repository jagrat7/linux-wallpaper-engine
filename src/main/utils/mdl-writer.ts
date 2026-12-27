// Writer for Wallpaper Engine's `.mdl` model container, the counterpart of `mdl.ts`.
// Layout: docs/re/formats/mdl.md, "Writing".

export interface ModelMesh {
  /** Material JSON, relative to the project folder. */
  material: string
  /** Three numbers per vertex. */
  positions: ArrayLike<number>
  /** Three per vertex; worked out from the triangles when left out. */
  normals?: ArrayLike<number>
  /** Two per vertex, with V counting down from the top of the picture. */
  uvs: ArrayLike<number>
  /** Three vertices per triangle, counterclockwise as seen from its front. */
  indices: ArrayLike<number>
  /** The four bones that move each vertex, and by how much of the whole. */
  joints?: ArrayLike<number>
  /** Four per vertex from 0 to 1: red, green, blue and opacity. */
  colors?: ArrayLike<number>
  weights?: ArrayLike<number>
}

export interface ModelBone {
  name: string
  /** The bone it hangs on, which comes before it, or -1. */
  parent: number
  /** 4×4 and relative to its parent, with its place in elements 12 to 14. */
  matrix: ArrayLike<number>
  /** How it swings on its own: JSON the renderer reads, or empty. */
  physics?: string
}

export interface ModelClip {
  id: number
  name: string
  mode: 'loop' | 'mirror' | 'single'
  fps: number
  /** The number of the last frame. */
  frames: number
  /** Per bone and per frame from 0: place, turn (radians about X, Y and Z) and scale, nine numbers. */
  tracks: ArrayLike<number>[]
}

export interface ModelData {
  meshes: ModelMesh[]
  bones?: ModelBone[]
  clips?: ModelClip[]
  /** A flat picture its bones bend, rather than a 3D model. */
  puppet?: boolean
}

const STATIC_FORMAT = 0xf
const SKINNED_FORMAT = 0x180000f
/** `a_Color4u`: four bytes at the end of a vertex. */
const COLOR_FORMAT = 0x8000000
/** Triangles name their vertices in 16 bits. */
export const MAX_MESH_VERTICES = 0xffff

const u8 = (...values: number[]) => Buffer.from(values)
const u32 = (...values: number[]) => Buffer.from(Uint32Array.from(values).buffer)
const f32 = (values: ArrayLike<number>) => Buffer.from(Float32Array.from(values).buffer)
const text = (value: string) => Buffer.from(`${value}\0`)
const blob = (data: Buffer) => Buffer.concat([u32(data.length), data])

const cross = (a: number[], b: number[]) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
const unit = (vector: number[], fallback: number[]) => {
  const length = Math.hypot(...vector)
  return length > 1e-12 ? vector.map((part) => part / length) : fallback
}

/** The direction each vertex faces, and the one its picture runs along, which lighting needs. */
function surface({ positions, normals, uvs, indices }: ModelMesh) {
  const count = positions.length / 3
  const facing = Array.from({ length: count }, () => [0, 0, 0])
  const along = Array.from({ length: count }, () => [0, 0, 0])
  const at = (index: number) => [0, 1, 2].map((axis) => positions[index * 3 + axis])
  for (let index = 0; index < indices.length; index += 3) {
    const corners = [indices[index], indices[index + 1], indices[index + 2]]
    const [a, b, c] = corners.map(at)
    const right = b.map((part, axis) => part - a[axis])
    const up = c.map((part, axis) => part - a[axis])
    const [s1, t1, s2, t2] = [1, 2].flatMap((corner) =>
      [0, 1].map((part) => uvs[corners[corner] * 2 + part] - uvs[corners[0] * 2 + part]),
    )
    const area = s1 * t2 - s2 * t1
    const normal = cross(right, up)
    for (const corner of corners) {
      for (const axis of [0, 1, 2]) {
        facing[corner][axis] += normal[axis]
        if (area) along[corner][axis] += (right[axis] * t2 - up[axis] * t1) / area
      }
    }
  }
  return facing.map((sum, index) => {
    const own = normals && [0, 1, 2].map((axis) => normals[index * 3 + axis])
    const normal = unit(own ?? sum, [0, 0, 1])
    const lean = along[index].reduce((total, part, axis) => total + part * normal[axis], 0)
    const tangent = unit(
      along[index].map((part, axis) => part - normal[axis] * lean),
      unit(cross(Math.abs(normal[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], normal), [1, 0, 0]),
    )
    return [...normal, ...tangent, 1]
  })
}

function meshBytes(mesh: ModelMesh, skinned: boolean, puppet: boolean, version: number) {
  const { material, positions, uvs, indices, joints, weights, colors } = mesh
  const count = positions.length / 3
  if (count > MAX_MESH_VERTICES) throw new Error('One part of the model has too many points')
  const bounds = puppet
    ? [0, 0, 0, 0, 0, 0]
    : [Math.min, Math.max].flatMap((furthest) =>
        [0, 1, 2].map((axis) => {
          let side = positions[axis]
          for (let index = 1; index < count; index++) {
            side = furthest(side, positions[index * 3 + axis])
          }
          return side
        }),
      )
  const vertices = surface(mesh).flatMap((frame, index) => [
    f32([positions[index * 3], positions[index * 3 + 1], positions[index * 3 + 2], ...frame]),
    ...(skinned
      ? [
          u32(...[0, 1, 2, 3].map((slot) => joints?.[index * 4 + slot] ?? 0)),
          f32([0, 1, 2, 3].map((slot) => weights?.[index * 4 + slot] ?? (slot === 0 ? 1 : 0))),
        ]
      : []),
    f32([uvs[index * 2], uvs[index * 2 + 1]]),
    ...(colors
      ? [u8(...[0, 1, 2, 3].map((part) => Math.round((colors[index * 4 + part] ?? 1) * 255)))]
      : []),
  ])
  return Buffer.concat([
    text(material),
    u32(0),
    f32(bounds),
    u32((skinned ? SKINNED_FORMAT : STATIC_FORMAT) | (colors ? COLOR_FORMAT : 0)),
    blob(Buffer.concat(vertices)),
    blob(Buffer.from(Uint16Array.from(indices).buffer)),
    // No original positions, parts or part groups
    ...(version >= 23 ? [u8(0, 0), u32(0)] : []),
  ])
}

const boneBytes = ({ name, parent, matrix, physics = '' }: ModelBone) =>
  Buffer.concat([text(name), u32(1, parent >>> 0), blob(f32(matrix)), text(physics)])

const clipBytes = ({ id, name, mode, fps, frames, tracks }: ModelClip) =>
  Buffer.concat([
    u32(id, 0),
    text(name),
    text(mode),
    f32([fps]),
    u32(frames, 0, tracks.length),
    ...tracks.flatMap((track) => [u32(0), blob(f32(track))]),
    // No textures, opacities, morphs, draw order or events
    Buffer.alloc(35),
  ])

/**
 * A model file. One without bones is version 19, the last whose several meshes every version of
 * linux-wallpaperengine draws; one with bones is version 23, as the 2.8.52 compiler writes it.
 */
export function writeMdl({ meshes, bones = [], clips = [], puppet = false }: ModelData): Buffer {
  const skinned = bones.length > 0
  const version = skinned ? 23 : 19
  const parts: Buffer[] = [
    text(`MDLV00${version}`),
    u32(skinned ? SKINNED_FORMAT : STATIC_FORMAT, 1, meshes.length),
    ...meshes.map((mesh) => meshBytes(mesh, skinned, puppet, version)),
  ]
  let length = parts.reduce((total, part) => total + part.length, 0)
  const section = (tag: string, body: Buffer) => {
    length += tag.length + 1 + 4 + body.length
    parts.push(text(tag), u32(length), body)
  }
  if (skinned) {
    // No controllers, matrices, rules, IK, bounds or draw order
    section(
      'MDLS0004',
      Buffer.concat([u32(bones.length), ...bones.map(boneBytes), Buffer.alloc(14)]),
    )
  }
  if (clips.length > 0) {
    section('MDLA0006', Buffer.concat([u32(clips.length), ...clips.map(clipBytes)]))
  }
  return Buffer.concat([...parts, u8(0)])
}
