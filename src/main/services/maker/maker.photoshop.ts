import { createHash } from 'node:crypto'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import {
  MAKER_BLEND_MODES,
  MAKER_MAX_IMAGE_SIDE,
  nextMakerId,
  type MakerDocument,
  type MakerLayer,
  type MakerPhotoshop,
  type MakerPhotoshopMode,
} from '@wallpaperx/contracts/maker'
import { MAKER_DEFAULT_PLACE } from '@wallpaperx/contracts/maker-space'
import { PuppetSource } from '@wallpaperx/contracts/puppet'
import { partPlace, placeNew } from '@wallpaperx/maker-space'
import { parsePuppet } from '@wallpaperx/puppet/compile'
import { carryOver, makeSheet, trim, type CharacterSheet } from '@wallpaperx/puppet/sheet'
import { Schema } from 'effect'
import { imageLayer } from '../../utils/maker-project'
import { flatten, photoshopSize, readPhotoshop, type PsdFile, type PsdLayer } from '../../utils/psd'
import { writeBitmap } from './maker.files'
import { editPuppet, readSource } from './maker.puppets'

// Photoshop files as layers, and bringing over what changed in one since.

type ImageLayer = Extract<MakerLayer, { kind: 'image' }>
interface Import {
  path: string
  as: MakerPhotoshopMode
  /** One of the layers it made before, to change them instead of adding more. */
  replace?: number
}

export async function openPhotoshop(file: string): Promise<PsdFile> {
  if (!path.isAbsolute(file)) throw new Error('That Photoshop file could not be found')
  const data = await fs.readFile(file).catch(() => {
    throw new Error(`${path.basename(file)} isn’t where it was`)
  })
  const { width, height } = photoshopSize(data)
  if (width > MAKER_MAX_IMAGE_SIDE || height > MAKER_MAX_IMAGE_SIDE) {
    throw new Error(`Photoshop files can be at most ${MAKER_MAX_IMAGE_SIDE} pixels on a side`)
  }
  return readPhotoshop(data)
}

export const describePhotoshop = ({ width, height, layers, rig }: PsdFile): MakerPhotoshop => ({
  width,
  height,
  layers: layers.length,
  ...(rig && {
    rig: {
      joints: rig.parts.length,
      warnings: rig.warnings,
      // One for each layer would fill the screen
      blocking: rig.blocking.slice(0, 8),
    },
  }),
})

/** The whole file as Photoshop shows it, or as its layers say when it holds no such picture. */
function wholePicture({ flat, layers }: PsdFile) {
  // Files saved without “maximize compatibility” have an empty one
  const drawn = flat && trim(flat)
  const whole = drawn ? flat : flatten(layers.filter(({ visible }) => visible))
  if (!whole) throw new Error('There is nothing drawn in that Photoshop file')
  return whole
}

const middle = ({
  x,
  y,
  width,
  height,
}: Pick<PsdLayer, 'x' | 'y' | 'width' | 'height'>): [number, number] => [
  x + width / 2,
  y + height / 2,
]
const listed = (names: readonly string[]) =>
  names.length > 6
    ? `${names.slice(0, 6).join(', ')} and ${names.length - 6} more`
    : names.join(', ')
const changes = (
  added: string[],
  changed: string[],
  gone: string[],
  lost: string[] = [],
  kept: string[] = [],
) =>
  [
    changed.length > 0 && `Changed: ${listed(changed)}`,
    added.length > 0 && `New: ${listed(added)}`,
    gone.length > 0 && `Gone from the file: ${listed(gone)}`,
    lost.length > 0 && `Not kept: ${listed(lost)}`,
    kept.length > 0 && `Left as they are, being puppets now: ${listed(kept)}`,
  ]
    .filter(Boolean)
    .join('. ') || 'Nothing changed in the Photoshop file'

/** Writes what a Photoshop file holds to a project, and gives the document with it. */
export async function addPhotoshop(
  dir: string,
  document: MakerDocument,
  { path: file, as, replace }: Import,
  psd: PsdFile,
): Promise<{ document: MakerDocument; note?: string }> {
  const replaced = document.layers.find(({ id }) => id === replace)
  if (replace !== undefined && (replaced?.kind !== 'image' || !replaced.photoshop)) {
    throw new Error('That layer didn’t come from a Photoshop file')
  }
  const old = replaced?.kind === 'image' ? replaced : undefined
  const name = path.basename(file, path.extname(file))
  // Fits the canvas, and keeps its size when it is as large
  const scale = Math.min(document.width / psd.width, document.height / psd.height)
  const place = ([x, y]: readonly [number, number]): [number, number] => [
    document.width / 2 + (x - psd.width / 2) * scale,
    document.height / 2 + (y - psd.height / 2) * scale,
  ]
  // In a 3D scene the file is one picture where the view looks, with its layers in it
  const sheet3d = placeNew(document, imageLayer(document, 1, '', psd.width, psd.height)).place
  const fromMiddle = ([x, y]: readonly [number, number]) =>
    [x - psd.width / 2, y - psd.height / 2] as const
  const swap = (next: ImageLayer) => ({
    ...document,
    layers: document.layers.map((layer) => (layer.id === old?.id ? next : layer)),
  })

  if (as === 'picture') {
    if (old?.puppet) {
      throw new Error('This layer is a puppet now, whose mesh is made for the old picture')
    }
    const whole = wholePicture(psd)
    const texture = await writeBitmap(dir, name, whole)
    const size: [number, number] = [whole.width, whole.height]
    const photoshop = { path: file, as }
    if (old) return { document: swap({ ...old, texture, size, photoshop }) }
    const layer = {
      ...imageLayer(document, nextMakerId(document), texture, ...size),
      name,
      origin: place(middle(whole)),
      ...(sheet3d && { place: partPlace(sheet3d, fromMiddle(middle(whole))) }),
      scale: [scale, scale] as [number, number],
      photoshop,
    }
    return { document: { ...document, layers: [...document.layers, layer] } }
  }
  if (as === 'puppet') return addCharacter()
  return addLayers()

  async function addCharacter() {
    const { rig } = psd
    if (!rig) throw new Error('That Photoshop file has no group named Rig')
    if (rig.blocking.length > 0) throw new Error(rig.blocking.join('. '))
    const sheet = makeSheet(rig.parts, psd, { texture: '', largest: MAKER_MAX_IMAGE_SIDE })
    const before = old?.puppet?.source ? await readSource(dir, old.puppet.model) : null
    const homes = Object.fromEntries(
      Object.entries(sheet.bones).map(([key, id]) => [
        key,
        sheet.source.puppet.bones.find((bone) => bone.id === id)?.origin ?? [],
      ]),
    )
    const { source, note } = before
      ? bringOver(parsePuppet(before), sheet, rig.drawings)
      : { source: sheet.source, note: rig.warnings.join('. ') || undefined }
    const texture = await writeBitmap(dir, name, sheet.sheet)
    const text = JSON.stringify(
      Schema.encodeSync(PuppetSource)({
        ...source,
        puppet: { ...source.puppet, texture: `../materials/${texture}`, material: texture },
        // What the next import compares with
        [ORIGIN]: { bones: sheet.bones, drawings: rig.drawings, homes, ...madeOf(source) },
      }),
    )
    const saved = await editPuppet(dir, { texture, source: text })
    if (!saved.model) throw new Error('The puppet could not be made')
    const clips = saved.clips ?? []
    const playing = old?.puppet?.animations.filter(({ clip }) =>
      clips.some(({ id }) => id === clip),
    )
    const id = old?.id ?? nextMakerId(document)
    const next: ImageLayer = {
      ...(old ?? {
        ...imageLayer(document, id, texture, 1, 1),
        name,
        scale: [scale, scale],
        place: sheet3d,
      }),
      texture,
      size: [sheet.sheet.width, sheet.sheet.height],
      photoshop: { path: file, as },
      puppet: {
        model: saved.model,
        source: true,
        drawn: true,
        ...(saved.points?.length && { points: saved.points }),
        clips,
        animations: playing ?? [],
      },
    }
    if (old) return { document: swap(next), note }
    return { document: { ...document, layers: [...document.layers, next] }, note }
  }

  async function addLayers() {
    const mine = (layer: MakerLayer): layer is ImageLayer =>
      layer.kind === 'image' &&
      layer.photoshop?.path === old?.photoshop?.path &&
      layer.photoshop?.as === 'layers'
    const existing = old ? document.layers.filter(mine) : []
    const added: string[] = []
    const changed: string[] = []
    // A mesh made for the old drawing would stretch the new one
    const kept: string[] = []
    let next = document
    const groups = new Map<string, number>()
    for (const layer of existing) {
      const { photoshop, parent } = layer
      const [group, ...inner] = photoshop?.layer?.split('/') ?? []
      if (inner.length > 0 && parent !== undefined) groups.set(group, parent)
    }
    for (const part of psd.layers) {
      const look = { opacity: part.opacity, blend: part.blend, visible: part.visible }
      const photoshop = { path: file, as, layer: part.key, place: middle(part), look }
      const size: [number, number] = [part.width, part.height]
      const own = existing.find((layer) => layer.photoshop?.layer === part.key)
      if (own?.puppet) {
        kept.push(part.name)
        continue
      }
      if (own) {
        const texture = await writeBitmap(dir, `${name}_${part.name}`, part)
        const same = own.texture && (await sameTexture(dir, own.texture, texture))
        const [dx, dy] = [0, 1].map(
          (axis) => photoshop.place[axis] - (own.photoshop?.place ?? photoshop.place)[axis],
        )
        if (same) await dropTexture(dir, texture)
        // Only what changed in the file since: the rest may be the author's own
        const was = own.photoshop?.look ?? look
        const restyled: Partial<ImageLayer> = {
          ...(was.visible !== look.visible && { visible: look.visible }),
          ...(was.opacity !== look.opacity && { alpha: look.opacity }),
          ...(was.blend !== look.blend && {
            colorBlendMode: MAKER_BLEND_MODES.findIndex((mode) => mode === look.blend),
          }),
        }
        if (same && dx === 0 && dy === 0 && Object.keys(restyled).length === 0) continue
        changed.push(part.name)
        // It moves as far as it did in the file, the way the layer is turned and sized now
        const turn = ((own.rotation ?? 0) * Math.PI) / 180
        const [x, y] = [dx * own.scale[0], dy * own.scale[1]]
        const moved: ImageLayer = {
          ...own,
          ...restyled,
          size,
          photoshop,
          texture: same ? own.texture : texture,
          origin: [
            own.origin[0] + x * Math.cos(turn) - y * Math.sin(turn),
            own.origin[1] + x * Math.sin(turn) + y * Math.cos(turn),
          ],
          ...(own.place && { place: partPlace(own.place, [dx, dy]) }),
        }
        next = {
          ...next,
          layers: next.layers.map((layer) => (layer.id === own.id ? moved : layer)),
        }
        continue
      }
      if (old) added.push(part.name)
      let parent = part.group === undefined ? undefined : groups.get(part.group)
      if (part.group !== undefined && parent === undefined) {
        parent = nextMakerId(next)
        groups.set(part.group, parent)
        const group: MakerLayer = {
          kind: 'group',
          id: parent,
          name: part.group,
          visible: true,
          origin: [document.width / 2, document.height / 2],
          ...(sheet3d && { place: { ...MAKER_DEFAULT_PLACE, origin: sheet3d.origin } }),
        }
        next = { ...next, layers: [...next.layers, group] }
      }
      const texture = await writeBitmap(dir, `${name}_${part.name}`, part)
      const layer: ImageLayer = {
        ...imageLayer(document, nextMakerId(next), texture, ...size),
        name: part.name,
        visible: part.visible,
        origin: place(middle(part)),
        ...(sheet3d && {
          place: partPlace(
            parent === undefined ? sheet3d : { ...sheet3d, origin: [0, 0, 0] },
            fromMiddle(middle(part)),
          ),
        }),
        scale: [scale, scale],
        ...(parent !== undefined && { parent }),
        ...(part.opacity < 1 && { alpha: part.opacity }),
        ...(part.blend !== 'Normal' && { colorBlendMode: MAKER_BLEND_MODES.indexOf(part.blend) }),
        photoshop,
      }
      next = { ...next, layers: [...next.layers, layer] }
    }
    if (!old) {
      if (psd.layers.length === 0) throw new Error('That Photoshop file has no painted layers')
      return { document: next }
    }
    const gone = existing.filter(
      ({ photoshop }) => !psd.layers.some(({ key }) => key === photoshop?.layer),
    )
    // They stay, as effects and motions may be on them
    return {
      document: next,
      note: changes(
        added,
        changed,
        gone.map((layer) => layer.name),
        [],
        kept,
      ),
    }
  }
}

/** Where a puppet's source keeps what it was made of. Wallpaper Engine passes over it. */
const ORIGIN = 'wallpaperx'
const Origin = Schema.Struct({
  bones: Schema.Record(Schema.String, Schema.Finite),
  /** Where each joint was on the sheet, and what the mesh and pose were, before any edit. */
  homes: Schema.Record(Schema.String, Schema.Array(Schema.Finite)),
  mesh: Schema.String,
  pose: Schema.String,
  drawings: Schema.Record(Schema.String, Schema.String),
})

/** What tells whether a puppet's mesh and pose were edited since they were made. */
const madeOf = ({ puppet }: PuppetSource) => {
  const digest = (part: unknown) =>
    createHash('sha1').update(JSON.stringify(part)).digest('hex').slice(0, 12)
  const mesh = puppet.vertices.map(({ position, uvs, indices, weights }) =>
    [position, uvs, indices, weights].map((numbers) => numbers?.map((part) => part.toFixed(4))),
  )
  return { mesh: digest([mesh, puppet.faces]), pose: digest(puppet.referencepose) }
}

function bringOver(old: PuppetSource, sheet: CharacterSheet, drawings: Record<string, string>) {
  const before = Schema.decodeUnknownOption(Origin)(old[ORIGIN])
  if (before._tag === 'None') return { source: sheet.source, note: undefined }
  const { homes, mesh, pose } = before.value
  const { source, bones, lost } = carryOver(old, before.value.bones, sheet, homes)
  if (madeOf(old).mesh !== mesh) lost.push('Painted weights and changes to the mesh')
  if (madeOf(old).pose !== pose) lost.push('Changes to the pose')
  sheet.bones = bones
  const was = before.value.drawings
  const label = (key: string) => key.split('/').at(-1) ?? key
  const keys = Object.keys(drawings)
  return {
    source,
    note: changes(
      keys.filter((key) => !(key in was)).map(label),
      keys.filter((key) => key in was && was[key] !== drawings[key]).map(label),
      Object.keys(was)
        .filter((key) => !(key in drawings))
        .map(label),
      lost,
    ),
  }
}

const textureFiles = (dir: string, texture: string) =>
  ['.png', '.tex-json', '.tex'].map((extension) => path.join(dir, 'materials', texture + extension))
async function sameTexture(dir: string, one: string, other: string) {
  const [a, b] = await Promise.all(
    [one, other].map((texture) => fs.readFile(textureFiles(dir, texture)[2]).catch(() => null)),
  )
  return Boolean(a && b?.equals(a))
}
const dropTexture = (dir: string, texture: string) =>
  Promise.all(textureFiles(dir, texture).map((file) => fs.rm(file, { force: true })))
