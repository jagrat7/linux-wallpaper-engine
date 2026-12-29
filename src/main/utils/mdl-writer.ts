// Writer for Wallpaper Engine's `.mdl` model container, the counterpart of `mdl.ts`.
// Layout: docs/re/formats/mdl.md, "Writing".

import type {
  ModelBone,
  ModelClip,
  ModelData,
  ModelMesh,
  ModelMorph,
} from '@wallpaperx/puppet/model'
import { worldOf } from '@wallpaperx/puppet/skeleton'

const STATIC_FORMAT = 0xf
const SKINNED_FORMAT = 0x180000f
/** Also says which row of the blend shapes a vertex has. */
const MORPHED_FORMAT = 0x181000e
/** `a_Color4u`: four bytes at the end of a vertex. */
const COLOR_FORMAT = 0x8000000
/** What a mesh has besides, which picks the shader Wallpaper Engine draws it with. */
const MESH_FLAGS = { alpha: 4, priority: 8, morphAlpha: 0x1000, morphNear: 0x2000 }
/** Triangles name their vertices in 16 bits. */
export const MAX_MESH_VERTICES = 0xffff

const u8 = (...values: number[]) => Buffer.from(values)
const u16 = (...values: number[]) => Buffer.from(Uint16Array.from(values).buffer)
const i32 = (values: number[]) => Buffer.from(Int32Array.from(values).buffer)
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

function meshBytes(
  mesh: ModelMesh,
  {
    skinned,
    puppet,
    version,
    flags,
    rows,
    unposed,
  }: {
    skinned: boolean
    puppet: boolean
    version: number
    flags: number
    /** The place of each vertex among those blend shapes move, from 1. */
    rows?: ReadonlyMap<number, number>
    unposed?: ArrayLike<number>
  },
) {
  const { material, positions, uvs, indices, joints, weights, colors, parts, masks = [] } = mesh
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
    f32([
      ...[0, 1, 2].map((axis) => positions[index * 3 + axis]),
      ...(rows ? [rows.get(index) ?? 0] : []),
      ...frame,
    ]),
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
    u32(flags),
    f32(bounds),
    u32(
      (rows ? MORPHED_FORMAT : skinned ? SKINNED_FORMAT : STATIC_FORMAT) |
        (colors ? COLOR_FORMAT : 0),
    ),
    blob(Buffer.concat(vertices)),
    blob(Buffer.from(Uint16Array.from(indices).buffer)),
    ...(version >= 23
      ? [
          ...(unposed ? [u8(1), u32(1), blob(f32(unposed))] : [u8(0)]),
          ...(parts
            ? [
                u8(1),
                blob(u32(...parts.flatMap(({ bone, first, count }) => [bone, 0, first, count]))),
              ]
            : [u8(0)]),
          u32(masks.length),
          ...masks.map(({ id, texture, invert, hide, additive, clipped, by }) =>
            Buffer.concat([
              u32(id, 0),
              text(texture),
              u32((additive ? 1 : 0) | (invert ? 10 : 0) | (hide ? 4 : 0)),
              u32(clipped.length, ...clipped),
              u32(by.length, ...by),
            ]),
          ),
        ]
      : []),
  ])
}

/** `kind` says whether a bone holds any of the mesh (1) and is part of a chain (2). */
const boneBytes = ({ name, parent, matrix, physics = '' }: ModelBone, kind = 1) =>
  Buffer.concat([text(name), u32(kind, parent >>> 0), blob(f32(matrix)), text(physics)])

const samples = (track: ArrayLike<number>, disabled = false) =>
  Buffer.concat([u32(disabled ? 1 : 0), blob(f32(track))])

function clipBytes(clip: ModelClip, { meshes, scale }: { meshes: number; scale: number }) {
  const { id, name, mode, fps, frames, tracks, disabled, controllers = [], rules = [] } = clip
  const { alphas, priorities, morphs, events = [] } = clip
  const each = (all?: ArrayLike<number>[]) =>
    all ? [u8(1), ...all.map((track) => samples(track))] : [u8(0)]
  return Buffer.concat([
    u32(id, 0),
    text(name),
    text(mode),
    f32([fps]),
    u32(frames, 0, tracks.length),
    ...tracks.map((track, bone) => samples(track, disabled?.[bone])),
    ...controllers.map((track) => samples(track)),
    ...rules.map((track) => samples(track)),
    // No textures
    u32(0),
    ...each(alphas),
    ...(morphs
      ? [
          u8(1),
          u32(1),
          f32([scale]),
          u16(morphs.length),
          ...morphs.flatMap(({ morph, weights }) => [u16(morph), blob(f32(weights))]),
          ...Array.from({ length: meshes - 1 }, () => u32(0)),
        ]
      : [u8(0)]),
    Buffer.alloc(24),
    ...each(priorities),
    u32(events.length),
    ...events.flatMap(({ seconds, payload }) => [f32([seconds]), text(payload)]),
  ])
}

const kindOf = ({ meshes, chains = [] }: ModelData, bone: number) => {
  const holds = meshes.some(({ joints = [], weights = [] }) =>
    Array.from(joints).some((joint, slot) => joint === bone && weights[slot] > 0),
  )
  return (holds ? 1 : 0) | (chains.some(({ joints }) => joints.includes(bone)) ? 2 : 0)
}

/** How the bones are tied to each other, and the order their parts are drawn in. */
function tiesBytes({
  bones = [],
  controllers = [],
  rules = [],
  chains = [],
  priorities,
}: ModelData) {
  // An end's own number, whether it has a target, may stretch and is a rope, and how long it is
  const ends = chains.map(({ joints, length, rope, stretch }) => {
    const end = joints[joints.length - 1]
    const target = controllers.some(({ bone, kind }) => bone === end && kind === 0)
    return Buffer.concat([
      u32(end, (target ? 1 : 0) | (stretch ? 2 : 0) | (rope ? 4 : 0)),
      f32([length, 0]),
      u16(joints.length),
      u32(...joints),
    ])
  })
  const places = bones.map(({ matrix }) => [0, 1, 2].map((axis) => matrix[12 + axis]))
  const world = worldOf(
    bones.map(({ matrix }) => Array.from(matrix)),
    bones.map(({ parent }) => parent),
  )
  const order = bones
    .map((_, bone) => bone)
    .toSorted((a, b) => (priorities?.[a] ?? a) - (priorities?.[b] ?? b))
  return Buffer.concat([
    u16(controllers.length),
    ...controllers.flatMap(({ bone, kind, matrix }) => [text(''), u32(bone, kind), f32(matrix)]),
    // No other matrices
    u8(0),
    u32(rules.length),
    ...rules.map(({ bone, target, placeOnly }, index) =>
      u32(bone, index, target, placeOnly ? 1 : 0),
    ),
    ...(chains.length > 0
      ? [
          u16(bones.length),
          f32(places.map((place) => Math.hypot(...place))),
          ...bones.map((_, above) => {
            const children = bones.flatMap(({ parent }, bone) => (parent === above ? [bone] : []))
            return Buffer.concat([
              u16(children.length),
              ...children.flatMap((bone) => [
                u32(bone),
                f32(
                  unit(
                    [0, 1, 2].map((axis) => world[bone][12 + axis] - world[above][12 + axis]),
                    [1, 0, 0],
                  ),
                ),
              ]),
            ])
          }),
        ]
      : [u16(0)]),
    u16(chains.length),
    ...chains.flatMap(({ joints }, index) => {
      const end = joints[joints.length - 1]
      const targets = controllers.flatMap(({ bone, kind }, controller) =>
        bone === end && kind === 0 ? [controller] : [],
      )
      return [
        u32(joints[0], targets.length, ...targets),
        u16(1),
        u32(joints[0]),
        u16(1),
        ends[index],
      ]
    }),
    // No bounds
    u8(0),
    ...(priorities ? [u8(1), u32(...order), u8(1), i32(priorities)] : [u8(0, 0)]),
  ])
}

/** The longest any vertex moves, which the shapes' numbers are a share of. */
const morphScale = (morphs: readonly ModelMorph[]) => {
  let farthest = 1
  for (const { vertices } of morphs) {
    for (const [x, y, z] of vertices.values()) farthest = Math.max(farthest, Math.hypot(x, y, z))
  }
  return farthest
}

function morphBytes(
  morphs: readonly ModelMorph[],
  rows: ReadonlyMap<number, number>,
  flags: number,
) {
  const scale = morphScale(morphs)
  const share = (value: number) => Math.trunc(Math.max(-1, Math.min(1, value)) * 32767)
  const i16 = (values: number[]) => Buffer.from(Int16Array.from(values).buffer)
  const moved = [...rows.keys()]
  return Buffer.concat([
    u16(morphs.length),
    f32([scale]),
    u32(rows.size),
    ...morphs.flatMap(({ id, name, vertices, near }) => {
      const row = (vertex: number) => vertices.get(vertex) ?? [0, 0, 0, 1]
      return [
        u32(id, 0),
        text(name),
        blob(
          i16(
            moved.flatMap((vertex) =>
              row(vertex)
                .slice(0, 3)
                .map((part) => share(part / scale)),
            ),
          ),
        ),
        blob(i16(moved.map((vertex) => share(row(vertex)[3])))),
        ...(flags & MESH_FLAGS.morphNear
          ? [
              u32(near?.bone ?? 0, near ? (near.axis ? 2 : 1) : 0),
              f32([near?.start ?? 0, near?.end ?? 0]),
            ]
          : []),
      ]
    }),
  ])
}

/**
 * A model file. One without bones is version 19, the last whose several meshes every version of
 * Lovely draws; one with bones is version 23, as the 2.8.52 compiler writes it.
 */
export function writeMdl(model: ModelData): Buffer {
  const { meshes, bones = [], clips = [], puppet = false } = model
  const { attachments = [], morphs = [], unposed } = model
  const skinned = bones.length > 0
  const version = skinned ? 23 : 19
  const rows = new Map(
    [...new Set(morphs.flatMap(({ vertices }) => [...vertices.keys()]))]
      .toSorted((a, b) => a - b)
      .map((vertex, index) => [vertex, index + 1]),
  )
  const flags =
    (clips.some(({ alphas }) => alphas) ? MESH_FLAGS.alpha : 0) |
    (clips.some(({ priorities }) => priorities) ? MESH_FLAGS.priority : 0) |
    (morphs.length > 0 ? MESH_FLAGS.morphAlpha : 0) |
    (morphs.some(({ near }) => near) ? MESH_FLAGS.morphNear : 0)
  const parts: Buffer[] = [
    text(`MDLV00${version}`),
    // Puppets keep the format of the oldest ones here, whatever their meshes have
    u32(skinned ? (puppet ? 0x1800009 : SKINNED_FORMAT) : STATIC_FORMAT, 1, meshes.length),
    ...meshes.map((mesh, index) =>
      meshBytes(mesh, {
        skinned,
        puppet,
        version,
        flags: index === 0 ? flags : 0,
        ...(index === 0 && morphs.length > 0 && { rows }),
        ...(index === 0 && unposed && { unposed: unposed.positions }),
      }),
    ),
  ]
  let length = parts.reduce((total, part) => total + part.length, 0)
  const section = (tag: string, body: Buffer) => {
    length += tag.length + 1 + 4 + body.length
    parts.push(text(tag), u32(length), body)
  }
  if (skinned) {
    section(
      'MDLS0004',
      Buffer.concat([
        u32(bones.length),
        ...bones.map((bone, index) => boneBytes(bone, kindOf(model, index))),
        tiesBytes(model),
      ]),
    )
  }
  if (attachments.length > 0) {
    section(
      'MDAT0001',
      Buffer.concat([
        u16(attachments.length),
        ...attachments.flatMap(({ bone, name, matrix }) => [u16(bone), text(name), f32(matrix)]),
      ]),
    )
  }
  if (clips.length > 0) {
    const context = { meshes: meshes.length, scale: morphScale(morphs) }
    section(
      'MDLA0006',
      Buffer.concat([u32(clips.length), ...clips.map((clip) => clipBytes(clip, context))]),
    )
  }
  if (morphs.length > 0) {
    section(
      'MDMP0001',
      Buffer.concat([morphBytes(morphs, rows, flags), ...meshes.slice(1).map(() => u16(0))]),
    )
  }
  if (unposed) {
    section('MDLE0002', blob(Buffer.concat(unposed.matrices.map((matrix) => f32(matrix)))))
  }
  return Buffer.concat([...parts, u8(0)])
}
