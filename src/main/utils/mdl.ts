// Reader for Wallpaper Engine's `.mdl` model container, ported from the verified reference in
// dev/re/tools/mdl.py. It reads what importing a model needs: its materials, its size and its
// animations. Layout and field meanings: docs/re/formats/mdl.md.

/** One animation of a puppet. */
export interface MdlClip {
  id: number
  name: string
}

export interface MdlInfo {
  /** The material JSON of each mesh, relative to the project folder. */
  materials: string[]
  /** A flat picture cut into a mesh that its skeleton bends, drawn as an image. Else a 3D model. */
  puppet: boolean
  /** The longest side of the box around a 3D model, in its own units. */
  extent: number
  /** Whether linux-wallpaperengine's 3D model reader (`CModel.cpp`) takes every mesh. */
  drawable: boolean
  clips: MdlClip[]
}

// The versions linux-wallpaperengine's puppet reader takes (`PuppetModel.cpp`)
const VERSIONS = { min: 13, max: 23 }
const SKIN_FORMAT = 0x1800000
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
  /** Skips a length and as many bytes. */
  blob() {
    this.skip(this.u32())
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
  const bounds = version >= 17 ? Array.from({ length: 6 }, reader.f32) : []
  const format = version >= 15 ? reader.u32() : headerFormat
  reader.blob()
  reader.blob()
  if (version >= 21) {
    if (reader.u8()) {
      reader.skip(4)
      reader.blob()
    }
    if (reader.u8()) reader.blob()
  }
  if (version >= 23 && reader.u32() !== 0)
    throw new Error('This model has parts nothing here reads')
  return { material, flags, bounds, format }
}

/** The bones, and how many controllers and blend rules each animation holds tracks for. */
function readSkeleton(reader: Reader, version: number) {
  const bones = reader.u32()
  for (let bone = 0; bone < bones; bone++) {
    reader.text()
    reader.skip(8)
    reader.blob()
    reader.text()
  }
  if (version < 2) return { bones, controllers: 0, blendRules: 0 }
  const controllers = reader.u16()
  for (let controller = 0; controller < controllers; controller++) {
    reader.text()
    reader.skip(72)
  }
  if (reader.u8()) reader.skip(64 * bones)
  // What follows, IK and draw order, changes nothing about the animations
  return { bones, controllers, blendRules: reader.u32() }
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
    reader.skip(8)
    const flags = reader.u32()
    reader.tracks(reader.u32())
    if (id <= MAX_CLIP_ID) clips.push({ id: Number(id), name: name || `Animation ${index + 1}` })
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
  }
  return clips
}

/** Reads a model file. Throws an error to show when it is not one, or one nothing here reads. */
export function readMdl(data: Buffer): MdlInfo {
  const version = Number(/^MDLV(\d{4})\0$/.exec(data.toString('latin1', 0, 9))?.[1])
  if (!version) throw new Error('That file is not a Wallpaper Engine model')
  if (version < VERSIONS.min || version > VERSIONS.max) {
    throw new Error(`linux-wallpaperengine can’t draw version ${version} of the model format`)
  }
  const reader = new Reader(data, 9)
  const headerFormat = reader.u32()
  const skins = reader.u32()
  const meshCount = reader.u32()
  const meshes = Array.from({ length: meshCount }, () =>
    readMesh(reader, version, headerFormat, skins),
  )
  if (meshes.length === 0) throw new Error('That model is empty')
  const bounds = meshes.flatMap((mesh) => mesh.bounds)
  // The compiler leaves a puppet's bounds at zero, and before version 17 there are none
  const flat = bounds.every((bound) => bound === 0)

  let clips: MdlClip[] = []
  let skeleton = { bones: 0, controllers: 0, blendRules: 0 }
  for (let tag = reader.text(); tag; tag = reader.text()) {
    const sectionVersion = Number(tag.slice(4))
    const end = reader.u32()
    if (tag.startsWith('MDLS')) skeleton = readSkeleton(reader, sectionVersion)
    if (tag.startsWith('MDLA')) clips = readClips(reader, sectionVersion, meshCount, skeleton)
    reader.offset = end
  }

  const side = (axis: number) =>
    Math.max(...meshes.map((mesh) => mesh.bounds[axis + 3] ?? 0)) -
    Math.min(...meshes.map((mesh) => mesh.bounds[axis] ?? 0))
  return {
    materials: meshes.map((mesh) => mesh.material),
    puppet: flat && skeleton.bones > 0 && meshes.some((mesh) => (mesh.format & SKIN_FORMAT) !== 0),
    extent: Math.max(side(0), side(1), side(2)),
    // It steps from one mesh to the next without the fields version 21 added between them
    drawable:
      version >= 17 &&
      skins === 1 &&
      meshCount <= 16 &&
      (meshCount === 1 || version < 21) &&
      meshes.every((mesh) => !(mesh.flags & 2) && MODEL_FORMATS.includes(mesh.format)),
    clips,
  }
}
