import { nativeImage } from 'electron'
import { createHash } from 'node:crypto'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { Schema } from 'effect'
import type { MakerAction, MakerPuppetFile } from '@wallpaperx/contracts/maker'
import { PuppetSource } from '@wallpaperx/contracts/puppet'
import { compilePuppet, parsePuppet, type PaintedMask } from '@wallpaperx/puppet/compile'
import { pointsOf } from '@wallpaperx/puppet/pose'
import { readMdl } from '../../utils/mdl'
import { writeMdl } from '../../utils/mdl-writer'
import { encodePng } from '../../utils/png'
import { readTexSize } from '../../utils/tex'
import { readTex } from '../../utils/tex-reader'
import { exists, toRgba } from './maker.files'

// Puppets edited in Create. The source is Wallpaper Engine's own `_puppet.json`, beside the model
// made of it, so its editor opens them too.

/** Beside `models/name_puppet.mdl`, `models/name_puppet.json`. */
const sourceOf = (model: string) => model.replace(/\.mdl$/, '.json')

export const readSource = (dir: string, model: string): Promise<string | null> =>
  fs.readFile(path.join(dir, sourceOf(model)), 'utf8').catch(() => null)

/** A picture's pixels as a PNG or JPEG file, from the picture it was made from or its texture. */
export async function readPicture(dir: string, texture: string): Promise<string> {
  for (const [extension, type] of [
    ['png', 'png'],
    ['jpg', 'jpeg'],
  ]) {
    const file = await fs
      .readFile(path.join(dir, 'materials', `${texture}.${extension}`))
      .catch(() => null)
    if (file) return `data:image/${type};base64,${file.toString('base64')}`
  }
  const picture = readTex(await fs.readFile(path.join(dir, 'materials', `${texture}.tex`)))
  if ('rgba' in picture) {
    return `data:image/png;base64,${encodePng(picture).toString('base64')}`
  }
  const image = nativeImage.createFromBuffer(picture.file)
  if (image.isEmpty()) throw new Error('The puppet’s picture could not be read')
  return `data:image/png;base64,${image.toPNG().toString('base64')}`
}

const unpack = (file: Buffer) => {
  const image = nativeImage.createFromBuffer(file)
  return { ...image.getSize(), rgba: toRgba(image) }
}

/** The masks a puppet names, as painted, read before it is compiled. */
async function readMasks(dir: string, names: readonly string[]) {
  const masks = new Map<string, PaintedMask>()
  for (const name of names) {
    if (!isInside(name)) continue
    const file = await fs.readFile(path.join(dir, 'materials', `${name}.tex`)).catch(() => null)
    const picture = file && readTex(file)
    if (!picture) continue
    const { width, height, rgba } = 'file' in picture ? unpack(picture.file) : picture
    masks.set(name, {
      width,
      height,
      data: Uint8Array.from({ length: rgba.length / 4 }, (_, pixel) => rgba[pixel * 4]),
    })
  }
  return (name: string) => masks.get(name) ?? null
}

const isInside = (name: string) => !path.isAbsolute(name) && !name.split(/[\\/]/).includes('..')

/**
 * Compiles a source for its picture in the project at `dir`. Throws an error to show. A renderer
 * that cannot clip a puppet's parts refuses one that has any, so `clip` leaves them whole.
 */
export async function compileSource(dir: string, source: string, clip = true) {
  const whole = parsePuppet(source)
  const parsed = clip ? whole : { ...whole, puppet: { ...whole.puppet, clippingmasks: [] } }
  const texture = parsed.puppet.texture.replace(/^(\.\.\/)?materials\//, '')
  // Without its picture yet, it is read as one that goes by the mesh
  const file =
    isInside(texture) &&
    (await fs.readFile(path.join(dir, 'materials', `${texture}.tex`)).catch(() => null))
  const size = file ? readTexSize(file) : undefined
  const mask = await readMasks(
    dir,
    (parsed.puppet.clippingmasks ?? []).map((clipping) => clipping.texture),
  )
  return {
    ...compilePuppet(parsed, { size: size && [size.width, size.height], mask }),
    size: size ?? { width: 0, height: 0 },
  }
}

/** A source whose picture goes by another name here, and the textures of its masks. */
export function renameSource(source: string, texture: string) {
  const parsed = parsePuppet(source)
  const puppet = { ...parsed.puppet, texture: `../materials/${texture}`, material: texture }
  return {
    text: JSON.stringify(Schema.encodeSync(PuppetSource)({ ...parsed, puppet })),
    masks: (parsed.puppet.clippingmasks ?? []).map((mask) => mask.texture),
  }
}

/** Reads a layer's puppet and picture to edit, or saves an edited one. Throws an error to show. */
export async function editPuppet(
  dir: string,
  {
    texture,
    model,
    source,
  }: Pick<Extract<MakerAction, { kind: 'puppet' }>, 'texture' | 'model' | 'source'>,
  canRigPuppets = true,
): Promise<MakerPuppetFile> {
  if (source === undefined) {
    const file = model && (await readSource(dir, model))
    return { image: await readPicture(dir, texture), ...(file && { source: file }) }
  }
  const { model: compiled, size } = await compileSource(dir, source, canRigPuppets)
  const mdl = writeMdl(compiled)
  const hash = createHash('sha1').update(source).digest('hex').slice(0, 10)
  const saved = `models/${texture}-${hash}_puppet.mdl`
  const to = path.join(dir, saved)
  await fs.mkdir(path.dirname(to), { recursive: true })
  // The source first: Wallpaper Engine compiles it again when it is the newer one
  await fs.writeFile(sourceOf(to), source)
  await fs.writeFile(to, mdl)
  return { model: saved, clips: readMdl(mdl).clips, points: pointsOf(compiled, size) }
}

/** Deletes the puppets of edits before the last, which nothing in `saved`, the document, names. */
export async function sweepPuppets(dir: string, saved: string) {
  const models = path.join(dir, 'models')
  for (const file of await fs.readdir(models).catch(() => [])) {
    if (!/-[0-9a-f]{10}_puppet\.mdl$/.test(file) || saved.includes(`"models/${file}"`)) continue
    await fs.rm(path.join(models, file))
    if (await exists(path.join(models, sourceOf(file))))
      await fs.rm(path.join(models, sourceOf(file)))
  }
}

/**
 * Takes the sources of puppets with swapped drawings out of an export. Wallpaper Engine would make
 * the model again from one, and doesn't take the drawings as they are kept here; the model it does.
 */
export async function dropFoldedSources(dir: string) {
  const models = path.join(dir, 'models')
  for (const file of await fs.readdir(models).catch(() => [])) {
    if (!file.endsWith('_puppet.json')) continue
    const source = path.join(models, file)
    const groups = await fs
      .readFile(source, 'utf8')
      .then((text) => parsePuppet(text).puppet.appearancegroups)
      .catch(() => null)
    if (groups?.length) await fs.rm(source)
  }
}
