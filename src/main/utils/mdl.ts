// Reader for Wallpaper Engine's `.mdl` model container, ported from the verified reference in
// dev/re/tools/mdl.py. It reads what importing a model needs: its materials, its size and its
// animations. Layout and field meanings: docs/re/formats/mdl.md.

/** One animation of a puppet. */
export interface MdlClip {
  id: number
  name: string
  /** The number of its last frame. */
  frames: number
  fps: number
}

export interface MdlInfo {
  /** The material JSON of each mesh, relative to the project folder. */
  materials: string[]
  /** A flat picture cut into a mesh that its skeleton bends, drawn as an image. Else a 3D model. */
  puppet: boolean
  /** The box around it in its own units: its lowest X, Y and Z, then its highest. */
  bounds: number[]
  /**
   * Whether Lovely takes it without `--check-model` to ask, as up to version 1.3.3:
   * a puppet up to version 23 without clipping masks, or a 3D model of few enough formats.
   */
  drawable: boolean
  clips: MdlClip[]
  /** The textures of its clipping masks, under materials/. */
  masks: string[]
  /** The names of its bones, in the file's order. */
  bones: string[]
}

// The versions of every model at hand; the layout of later ones is unknown
const VERSIONS = { min: 4, max: 26 }
const SKIN_FORMAT = 0x1800000
// The bytes each bit of a vertex format adds, after its position
const VERTEX_BYTES: Record<number, number> = {
  0x2: 12,
  0x4: 16,
  0x800000: 16,
  0x1000000: 16,
  0x2000000: 12,
  0x8000: 16,
  0x8: 8,
  0x10: 12,
  0x20: 16,
  0x40: 8,
  0x80: 12,
  0x100: 16,
  0x200: 8,
  0x400: 12,
  0x800: 16,
  0x1000: 8,
  0x2000: 12,
  0x4000: 16,
  0x20000: 8,
  0x40000: 12,
  0x80000: 16,
  0x100000: 8,
  0x200000: 12,
  0x400000: 16,
  0x4000000: 8,
  0x8000000: 4,
}
// Position, normal, tangent and uv, and the same with bones
const MODEL_FORMATS = [0xf, 0x180000f]
// The renderer keeps a scene's animation id in a signed 32-bit integer
const MAX_CLIP_ID = 2n ** 31n - 1n

/** Steps through a model's bytes; a read past the end throws a RangeError. */
class Reader {
  constructor(
    private readonly data: Buffer,
    public offset = 0,
  ) {}

  skip(bytes: number) {
    if (this.offset + bytes > this.data.length) throw new RangeError('The model file is cut short')
    this.offset += bytes
  }
  private next(bytes: number) {
    const start = this.offset
    this.skip(bytes)
    return start
  }
  u8 = () => this.data.readUInt8(this.next(1))
  u16 = () => this.data.readUInt16LE(this.next(2))
  u32 = () => this.data.readUInt32LE(this.next(4))
  u64 = () => this.data.readBigUInt64LE(this.next(8))
  f32 = () => this.data.readFloatLE(this.next(4))
  text() {
    const end = this.data.indexOf(0, this.offset)
    if (end < 0) throw new RangeError('The model file is cut short')
    const start = this.next(end + 1 - this.offset)
    return this.data.toString('utf8', start, end)
  }
  /** A length and as many bytes, whose place it returns. */
  blob() {
    const bytes = this.u32()
    const start = this.next(bytes)
    return { start, end: start + bytes }
  }
  /** The lowest and highest position in a blob of vertices, each `stride` bytes long. */
  box(stride: number) {
    const { start, end } = this.blob()
    const box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]
    for (let vertex = start; vertex + stride <= end; vertex += stride) {
      for (let axis = 0; axis < 3; axis++) {
        const value = this.data.readFloatLE(vertex + axis * 4)
        box[axis] = Math.min(box[axis], value)
        box[axis + 3] = Math.max(box[axis + 3], value)
      }
    }
    return box
  }
  /** Skips `count` tracks: flags, then a blob of samples. */
  tracks(count: number) {
    for (let track = 0; track < count; track++) {
      this.skip(4)
      this.blob()
    }
  }
}

function readMesh(reader: Reader, version: number, headerFormat: number, skins: number) {
  const material = reader.text()
  for (let skin = 1; skin < skins; skin++) reader.text()
  const flags = reader.u32()
  if (flags & 2) reader.skip(4)
  // A puppet's are all zero
  const boxed = version >= 17 && Array.from({ length: 6 }, reader.f32).some((side) => side !== 0)
  const format = version >= 15 ? reader.u32() : headerFormat
  const stride = Object.entries(VERTEX_BYTES).reduce(
    (total, [bit, bytes]) => total + (format & Number(bit) ? bytes : 0),
    format & 0x10000 ? 16 : 12,
  )
  const box = reader.box(stride)
  reader.blob()
  if (version >= 21) {
    if (reader.u8()) {
      reader.skip(4)
      reader.blob()
    }
    if (reader.u8()) reader.blob()
  }
  // Clipping masks: what each one shows, and where
  const masks: string[] = []
  for (let left = version >= 23 ? reader.u32() : 0; left > 0; left--) {
    reader.skip(8)
    masks.push(reader.text())
    reader.skip(4)
    reader.skip(4 * reader.u32())
    reader.skip(4 * reader.u32())
  }
  return { material, flags, boxed, box, format, masks }
}

/** The bones, and how many controllers and blend rules each animation holds tracks for. */
function readSkeleton(reader: Reader, version: number) {
  const bones = reader.u32()
  const names: string[] = []
  for (let bone = 0; bone < bones; bone++) {
    names.push(reader.text())
    reader.skip(8)
    reader.blob()
    reader.text()
  }
  if (version < 2) return { bones, names, controllers: 0, blendRules: 0 }
  const controllers = reader.u16()
  for (let controller = 0; controller < controllers; controller++) {
    reader.text()
    reader.skip(72)
  }
  if (reader.u8()) reader.skip(64 * (bones + (version === 4 ? controllers : 0)))
  // What follows, IK and draw order, changes nothing about the animations
  return { bones, names, controllers, blendRules: reader.u32() }
}

function readClips(
  reader: Reader,
  version: number,
  meshes: number,
  { bones, controllers, blendRules }: ReturnType<typeof readSkeleton>,
): MdlClip[] {
  const clips: MdlClip[] = []
  const count = reader.u32()
  for (let index = 0; index < count; index++) {
    const id = reader.u64()
    const name = reader.text()
    reader.text()
    const fps = reader.f32()
    const frames = reader.u32()
    const flags = reader.u32()
    reader.tracks(reader.u32())
    if (id <= MAX_CLIP_ID) {
      clips.push({ id: Number(id), name: name || `Animation ${index + 1}`, frames, fps })
    }
    if (version < 6) {
      reader.skip(version === 1 ? 4 : version === 3 ? 9 : 34)
      continue
    }
    reader.tracks(controllers + blendRules)
    reader.tracks(reader.u32())
    if (reader.u8()) reader.tracks(bones)
    if (reader.u8()) {
      for (let mesh = 0; mesh < meshes; mesh++) {
        if (!(reader.u32() & 1)) continue
        reader.skip(4)
        const weights = reader.u16()
        for (let weight = 0; weight < weights; weight++) {
          reader.skip(2)
          reader.blob()
        }
      }
    }
    reader.skip(24)
    if (reader.u8()) reader.tracks(bones)
    if (flags & 1) reader.skip(18)
    const events = reader.u32()
    for (let event = 0; event < events; event++) {
      reader.skip(4)
      reader.text()
    }
    // Since Wallpaper Engine 2.9, a list only 3D models have been seen to use
    if (version >= 7 && reader.u32() !== 0)
      throw new Error('This model has animations nothing here reads')
  }
  return clips
}

/** Reads a model file. Throws an error to show when it is not one, or one nothing here reads. */
export function readMdl(data: Buffer): MdlInfo {
  const version = Number(/^MDLV(\d{4})\0$/.exec(data.toString('latin1', 0, 9))?.[1])
  if (!version) throw new Error('That file is not a Wallpaper Engine model')
  if (version < VERSIONS.min || version > VERSIONS.max) {
    throw new Error(`Nothing here reads version ${version} of the model format`)
  }
  const reader = new Reader(data, 9)
  const headerFormat = reader.u32()
  const skins = reader.u32()
  const meshCount = reader.u32()
  const meshes = Array.from({ length: meshCount }, () =>
    readMesh(reader, version, headerFormat, skins),
  )
  if (meshes.length === 0) throw new Error('That model is empty')
  let clips: MdlClip[] = []
  let skeleton: ReturnType<typeof readSkeleton> = {
    bones: 0,
    names: [],
    controllers: 0,
    blendRules: 0,
  }
  // Before version 13 nothing follows the meshes, and version 24 added eight bytes
  if (version >= 24) reader.skip(8)
  for (let tag = version < 13 ? '' : reader.text(); tag; tag = reader.text()) {
    const sectionVersion = Number(tag.slice(4))
    const end = reader.u32()
    if (end < reader.offset || end > data.length)
      throw new RangeError('The model file is cut short')
    if (tag.startsWith('MDLS')) skeleton = readSkeleton(reader, sectionVersion)
    if (tag.startsWith('MDLA')) clips = readClips(reader, sectionVersion, meshCount, skeleton)
    reader.offset = end
  }

  const puppet =
    skeleton.bones > 0 && meshes.some(({ format, boxed }) => (format & SKIN_FORMAT) !== 0 && !boxed)
  const masks = [...new Set(meshes.flatMap((mesh) => mesh.masks))]
  return {
    materials: meshes.map((mesh) => mesh.material),
    masks,
    puppet,
    bounds: [0, 1, 2, 3, 4, 5].map((side) =>
      (side < 3 ? Math.min : Math.max)(...meshes.map(({ box }) => box[side])),
    ),
    drawable: puppet
      ? version <= 23 && masks.length === 0
      : version >= 17 &&
        version <= 23 &&
        skins === 1 &&
        meshCount <= 16 &&
        // It steps from one mesh to the next without the fields version 21 added between them
        (meshCount === 1 || version < 21) &&
        meshes.every((mesh) => !(mesh.flags & 2) && MODEL_FORMATS.includes(mesh.format)),
    clips,
    bones: skeleton.names,
  }
}
