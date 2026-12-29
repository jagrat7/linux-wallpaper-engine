import {
  MAKER_MAX_IMAGE_SIDE,
  MAKER_PICTURE_MATERIAL,
  nextMakerId,
  type MakerDocument,
  type MakerPuppetFile,
} from '@wallpaperx/contracts/maker'
import { partPlace } from '@wallpaperx/maker-space'
import { makeSheet, type Bitmap } from '@wallpaperx/puppet/sheet'
import type { PuppetSource } from '@wallpaperx/contracts/puppet'
import { pictureToCanvas, type PictureLayer } from '@/lib/maker'
import type { Models } from './models'
import {
  cutCharacter,
  cutLayers,
  fillSmoothly,
  holeBehind,
  selectionAt,
  type CutPart,
} from './pixels'

const canvasOf = ({ width, height }: { width: number; height: number }) => {
  const canvas = new OffscreenCanvas(width, height)
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('The picture could not be read')
  return { canvas, context }
}

export function pixelsOf(image: CanvasImageSource, width: number, height: number): Bitmap {
  const { context } = canvasOf({ width, height })
  context.drawImage(image, 0, 0)
  return { width, height, rgba: new Uint8Array(context.getImageData(0, 0, width, height).data) }
}

async function toFile(bitmap: Bitmap, name: string): Promise<File> {
  const { canvas, context } = canvasOf(bitmap)
  const pixels = Uint8ClampedArray.from(bitmap.rgba)
  context.putImageData(new ImageData(pixels, bitmap.width, bitmap.height), 0, 0)
  return new File([await canvas.convertToBlob({ type: 'image/png' })], `${name}.png`, {
    type: 'image/png',
  })
}

// Made for the whole picture, so stretched over a piece of it they would be wrong
const MAPS = new Set(
  MAKER_PICTURE_MATERIAL.flatMap(({ key, control }) => (control === 'texture' ? [key] : [])),
)
const withoutMaps = (material: NonNullable<PictureLayer['material']>) => ({
  ...material,
  values: Object.fromEntries(Object.entries(material.values).filter(([key]) => !MAPS.has(key))),
})

interface CutInput {
  layer: PictureLayer
  picture: Bitmap
  as: 'layers' | 'puppet'
  /** Picked on masks this large. */
  parts: readonly CutPart[]
  mask: { width: number; height: number }
  fill: boolean
  models: Pick<Models, 'fill' | 'signal'>
  /** Adds a picture to the project, returning its texture. */
  save: (file: File) => Promise<string | null>
  /** Makes a puppet's file of a source for a texture of the project. */
  savePuppet: (texture: string, source: PuppetSource) => Promise<MakerPuppetFile>
}

/** Cuts a layer's picture up and saves the pieces. Returns the edit that puts them in the scene. */
export async function cutUp({
  layer,
  picture,
  as,
  parts: small,
  mask,
  fill,
  models,
  save,
  savePuppet,
}: CutInput): Promise<{ edit: (document: MakerDocument) => MakerDocument; note?: string }> {
  const { width, height } = picture
  const parts = small.map((part) => ({
    ...part,
    picked: selectionAt({ ...mask, pixels: part.picked }, picture),
  }))
  const saved = async (bitmap: Bitmap, name: string) => {
    models.signal.throwIfAborted()
    const texture = await save(await toFile(bitmap, name))
    if (!texture) throw new Error('The pieces could not be saved')
    return texture
  }
  type Piece = Pick<PictureLayer, 'name' | 'texture' | 'size' | 'puppet'> & {
    /** Its middle, in the picture's pixels. */
    place: [number, number]
  }
  const pieces: Piece[] = []
  if (as === 'puppet') {
    const made = makeSheet(cutCharacter(picture, parts), picture, {
      texture: '',
      largest: MAKER_MAX_IMAGE_SIDE,
    })
    const texture = await saved(made.sheet, `${layer.name}_puppet`)
    const file = await savePuppet(texture, {
      ...made.source,
      puppet: { ...made.source.puppet, texture: `../materials/${texture}`, material: texture },
    })
    if (!file.model) throw new Error('The puppet could not be made')
    pieces.push({
      name: `${layer.name} puppet`,
      texture,
      size: [made.sheet.width, made.sheet.height],
      place: [width / 2, height / 2],
      puppet: {
        model: file.model,
        source: true,
        drawn: true,
        ...(file.points?.length && { points: file.points }),
        clips: file.clips ?? [],
        animations: [],
      },
    })
  } else {
    // Back to front, as a scene's layers are
    for (const { part, bitmap } of cutLayers(picture, parts).toReversed()) {
      pieces.push({
        name: part.name,
        texture: await saved(bitmap, part.name),
        size: [bitmap.width, bitmap.height],
        place: [bitmap.x + bitmap.width / 2, bitmap.y + bitmap.height / 2],
      })
    }
  }
  if (pieces.length === 0) throw new Error('There is nothing drawn where you picked')

  let behind: string | undefined
  let note: string | undefined
  if (fill) {
    const hole = holeBehind(parts, width, height)
    const rgba = await models.fill(picture, hole).catch((error: unknown) => {
      models.signal.throwIfAborted()
      note = `Filled in with plain colors: ${error instanceof Error ? error.message : 'the model didn’t run'}`
      return fillSmoothly(picture, hole)
    })
    behind = await saved({ width, height, rgba }, `${layer.name}_background`)
  }
  models.signal.throwIfAborted()
  return {
    note,
    edit: (document) => {
      const added = pieces.reduce<PictureLayer[]>((layers, { place, ...piece }, index) => {
        // The pieces are no longer what the Photoshop file has
        const { photoshop: _, bindings: __, scripts: ___, tracks: ____, ...look } = layer
        return [
          ...layers,
          {
            ...look,
            ...piece,
            id: nextMakerId(document) + index,
            origin: pictureToCanvas(document, layer, place),
            ...(layer.place && {
              place: partPlace(layer.place, [place[0] - width / 2, place[1] - height / 2]),
            }),
            ...(layer.material && { material: withoutMaps(layer.material) }),
            effects: [],
            animations: undefined,
          },
        ]
      }, [])
      return {
        ...document,
        layers: document.layers.flatMap((one) =>
          one.id === layer.id && one.kind === 'image'
            ? [behind ? { ...one, texture: behind, photoshop: undefined } : one, ...added]
            : [one],
        ),
      }
    },
  }
}
