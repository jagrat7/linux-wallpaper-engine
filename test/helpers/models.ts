import * as fs from 'node:fs'
import * as path from 'node:path'
import { TEX_FLAGS, encodeTex } from '../../src/main/utils/tex.ts'

// Small Wallpaper Engine models in the format its 2.8.52 compiler writes (docs/re/formats/mdl.md),
// each in a project folder with the material and picture it uses.

const u32 = (...values: number[]) => Buffer.from(new Uint32Array(values).buffer)
const f32 = (...values: number[]) => Buffer.from(new Float32Array(values).buffer)
const text = (value: string) => Buffer.from(`${value}\0`)
const blob = (...parts: Buffer[]) => {
  const data = Buffer.concat(parts)
  return Buffer.concat([u32(data.length), data])
}

interface Mesh {
  material: string
  bounds: number[]
  format: number
  vertices: Buffer[]
  indices: number[]
}

const model = ({ material, bounds, format, vertices, indices }: Mesh) =>
  Buffer.concat([
    text('MDLV0023'),
    u32(format, 1, 1),
    text(material),
    u32(0),
    f32(...bounds),
    u32(format),
    blob(...vertices),
    blob(Buffer.from(new Uint16Array(indices).buffer)),
    // No vertex set, parts or part groups
    Buffer.from([0, 0]),
    u32(0),
  ])

const NORMAL_AND_TANGENT = [0, 0, 1, 1, 0, 0, 1]
const QUAD = [
  [-1, 1],
  [1, 1],
  [1, -1],
  [-1, -1],
]
const QUAD_INDICES = [0, 1, 2, 0, 2, 3]

/**
 * A square puppet with one bone and two one-frame-a-second animations that hold still: `Right`
 * keeps it `size` pixels right of its place, and `Down` as far below. With `solid` it is a flat 3D
 * model with the same bone and animations instead, which only the box around it tells apart.
 */
export function puppetMdl(material: string, size: number, solid = false): Buffer {
  const half = size / 2
  const head = model({
    material,
    bounds: solid ? [-half, -half, 0, half, half, 0] : [0, 0, 0, 0, 0, 0],
    format: 0x180000f,
    vertices: QUAD.map(([x, y]) =>
      Buffer.concat([
        f32((x * size) / 2, (y * size) / 2, 0, ...NORMAL_AND_TANGENT),
        u32(0, 0, 0, 0),
        f32(1, 0, 0, 0, (x + 1) / 2, (1 - y) / 2),
      ]),
    ),
    indices: QUAD_INDICES,
  })
  const identity = f32(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1)
  const skeleton = Buffer.concat([
    u32(1),
    text('Root'),
    u32(1, 0xffffffff),
    blob(identity),
    text(''),
    // No controllers, matrices, blend rules, IK, bounds or draw order
    Buffer.alloc(2 + 1 + 4 + 2 + 2 + 3),
  ])
  const clip = (id: number, name: string, x: number, y: number) => {
    const frame = f32(x, y, 0, 0, 0, 0, 1, 1, 1)
    return Buffer.concat([
      u32(id, 0),
      text(name),
      text('loop'),
      f32(1),
      // Frames, flags, tracks, and the track's flags
      u32(1, 0, 1, 0),
      blob(frame, frame),
      Buffer.alloc(35),
    ])
  }
  const animations = Buffer.concat([u32(2), clip(7, 'Right', size, 0), clip(9, 'Down', 0, -size)])
  let data = head
  for (const [tag, body] of [
    ['MDLS0004', skeleton],
    ['MDLA0006', animations],
  ] as const) {
    data = Buffer.concat([data, text(tag), u32(data.length + 13 + body.length), body])
  }
  return Buffer.concat([data, Buffer.from([0])])
}

/** A flat square 3D model, `size` units wide, in a vertex `format` (0xf has normals and tangents). */
export function squareMdl(material: string, size: number, format = 0xf): Buffer {
  const half = size / 2
  return Buffer.concat([
    model({
      material,
      bounds: [-half, -half, 0, half, half, 0],
      format,
      vertices: QUAD.map(([x, y]) =>
        f32(
          x * half,
          y * half,
          0,
          ...(format === 0xf ? NORMAL_AND_TANGENT : []),
          (x + 1) / 2,
          (1 - y) / 2,
        ),
      ),
      indices: QUAD_INDICES,
    }),
    Buffer.from([0]),
  ])
}

const write = (file: string, data: Buffer | string) => {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, data)
}

/** Writes a material and the solid picture it draws, both named `name`, into a project folder. */
export function writeMaterial(
  project: string,
  name: string,
  [red, green, blue]: [number, number, number],
  size = 64,
  shader = 'genericimage4',
) {
  write(
    path.join(project, `materials/${name}.json`),
    JSON.stringify({
      passes: [
        {
          blending: 'translucent',
          cullmode: 'nocull',
          depthtest: 'disabled',
          depthwrite: 'disabled',
          shader,
          textures: [name],
        },
      ],
    }),
  )
  const rgba = new Uint8Array(size * size * 4)
  for (let offset = 0; offset < rgba.length; offset += 4) rgba.set([red, green, blue, 255], offset)
  write(
    path.join(project, `materials/${name}.tex`),
    encodeTex({ width: size, height: size, rgba, flags: TEX_FLAGS.clampUvs }),
  )
}

/** Writes a model into a project folder's `models`, and returns its path. */
export function writeModelFile(project: string, name: string, data: Buffer): string {
  const file = path.join(project, 'models', name)
  write(file, data)
  return file
}

/** Packs files into a `scene.pkg` (docs/re/formats/pkg.md), by their path from the project folder. */
export function packScene(files: Record<string, Buffer | string>): Buffer {
  const named = (value: string) =>
    Buffer.concat([u32(Buffer.byteLength(value)), Buffer.from(value)])
  const entries = Object.entries(files).map(([name, data]) => ({ name, data: Buffer.from(data) }))
  let offset = 0
  const table = entries.map(({ name, data }) => {
    const entry = Buffer.concat([named(name), u32(offset, data.length)])
    offset += data.length
    return entry
  })
  return Buffer.concat([
    named('PKGV0024'),
    u32(entries.length),
    ...table,
    ...entries.map(({ data }) => data),
  ])
}
