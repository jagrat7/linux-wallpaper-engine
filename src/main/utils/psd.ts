import { createHash } from 'node:crypto'
import { initializeCanvas, readPsd, type BlendMode, type Layer, type PixelData } from 'ag-psd'
import { trim, type PlacedBitmap, type SheetPart } from '@wallpaperx/puppet/sheet'
import type { MAKER_BLEND_MODES } from '@wallpaperx/contracts/maker'

// Photoshop files: their layers as pictures, and characters set up in them the way Wallpaper Engine
// 2.9 reads them. A group named Rig holds a group for each joint, one inside the other. A joint's
// drawing is its own layers, or a group in it named Artwork. A group named Appearances holds groups
// of drawings that take each other's place. A painted layer whose name starts with joint marks what
// the joint turns around.

// The reader asks a canvas only for room to put pixels in
initializeCanvas(
  () => {
    throw new Error('it has a kind of layer that can’t be read')
  },
  (width, height) => ({
    width,
    height,
    colorSpace: 'srgb',
    data: new Uint8ClampedArray(width * height * 4),
  }),
)

type Blend = (typeof MAKER_BLEND_MODES)[number]
const BLENDS: Partial<Record<BlendMode, Blend>> = {
  darken: 'Darken',
  multiply: 'Multiply',
  'color burn': 'Color burn',
  'linear burn': 'Linear burn',
  lighten: 'Lighten',
  screen: 'Screen',
  'color dodge': 'Color dodge',
  'linear dodge': 'Add',
  overlay: 'Overlay',
  'soft light': 'Soft light',
  'hard light': 'Hard light',
  'vivid light': 'Vivid light',
  'linear light': 'Linear light',
  'pin light': 'Pin light',
  'hard mix': 'Hard mix',
  difference: 'Difference',
  exclusion: 'Exclusion',
  subtract: 'Subtract',
  hue: 'Hue',
  saturation: 'Saturation',
  color: 'Color',
  luminosity: 'Luminosity',
}

export interface PsdLayer extends PlacedBitmap {
  /** Its name with the groups it is in, unlike every other's. */
  key: string
  name: string
  /** The outermost group it is in. */
  group?: string
  visible: boolean
  opacity: number
  blend: Blend
}

export interface PsdRig {
  parts: SheetPart[]
  /** Which drawing each key is, to tell what changed since last time. */
  drawings: Record<string, string>
  warnings: string[]
  /** What must be put right in the file first. */
  blocking: string[]
}

export interface PsdFile {
  width: number
  height: number
  layers: PsdLayer[]
  /** The whole picture as Photoshop last saw it, when the file has it. */
  flat: PlacedBitmap | null
  rig: PsdRig | null
}

/** 8-bit pixels, whatever depth the file has. */
function bytes({ data }: PixelData): Uint8Array {
  if (data instanceof Uint16Array) return Uint8Array.from(data, (part) => part >> 8)
  if (data instanceof Float32Array) {
    // 32-bit channels are linear light, apart from opacity
    return Uint8Array.from(data, (part, index) => {
      const kept = Math.min(1, Math.max(0, part))
      return Math.round((index % 4 === 3 ? kept : kept ** (1 / 2.2)) * 255)
    })
  }
  return new Uint8Array(data)
}

/** A layer's pixels, less what its own mask hides. */
function bitmapOf({ imageData, left = 0, top = 0, mask }: Layer): PlacedBitmap | null {
  if (!imageData || imageData.width === 0 || imageData.height === 0) return null
  const { width, height } = imageData
  const rgba = bytes(imageData)
  if (mask && !mask.disabled && (mask.imageData || mask.defaultColor === 0)) {
    const pixels = mask.imageData && bytes(mask.imageData)
    const { width: maskWidth = 0, height: maskHeight = 0 } = mask.imageData ?? {}
    const [maskLeft, maskTop] = [mask.left ?? 0, mask.top ?? 0]
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const [mx, my] = [x + left - maskLeft, y + top - maskTop]
        const inside = mx >= 0 && my >= 0 && mx < maskWidth && my < maskHeight
        const shown =
          pixels && inside ? pixels[(my * maskWidth + mx) * 4] : (mask.defaultColor ?? 0)
        const at = (y * width + x) * 4 + 3
        rgba[at] = Math.round((rgba[at] * shown) / 255)
      }
    }
  }
  return { x: left, y: top, width, height, rgba }
}

/** Keeps only what lies over `base`, as a layer clipped to it does. */
function clipTo(bitmap: PlacedBitmap, base: PlacedBitmap): PlacedBitmap {
  const rgba = Uint8Array.from(bitmap.rgba)
  for (let y = 0; y < bitmap.height; y++) {
    for (let x = 0; x < bitmap.width; x++) {
      const [bx, by] = [x + bitmap.x - base.x, y + bitmap.y - base.y]
      const inside = bx >= 0 && by >= 0 && bx < base.width && by < base.height
      const at = (y * bitmap.width + x) * 4 + 3
      rgba[at] = inside
        ? Math.round((rgba[at] * base.rgba[(by * base.width + bx) * 4 + 3]) / 255)
        : 0
    }
  }
  return { ...bitmap, rgba }
}

/** Lays pictures over one another, the first at the bottom, each as see-through as it says. */
export function flatten(
  bitmaps: readonly (PlacedBitmap & { opacity: number })[],
): PlacedBitmap | null {
  const drawn = bitmaps.filter(({ width, height }) => width > 0 && height > 0)
  if (drawn.length === 0) return null
  const [x, y] = [Math.min(...drawn.map((one) => one.x)), Math.min(...drawn.map((one) => one.y))]
  const width = Math.max(...drawn.map((one) => one.x + one.width)) - x
  const height = Math.max(...drawn.map((one) => one.y + one.height)) - y
  const rgba = new Uint8Array(width * height * 4)
  for (const bitmap of drawn) {
    for (let row = 0; row < bitmap.height; row++) {
      for (let column = 0; column < bitmap.width; column++) {
        const from = (row * bitmap.width + column) * 4
        const over = (bitmap.rgba[from + 3] / 255) * bitmap.opacity
        if (over === 0) continue
        const to = ((row + bitmap.y - y) * width + column + bitmap.x - x) * 4
        const under = (rgba[to + 3] / 255) * (1 - over)
        const alpha = over + under
        for (let part = 0; part < 3; part++) {
          rgba[to + part] = Math.round(
            (bitmap.rgba[from + part] * over + rgba[to + part] * under) / alpha,
          )
        }
        rgba[to + 3] = Math.round(alpha * 255)
      }
    }
  }
  return trim({ x, y, width, height, rgba })
}

/**
 * The pictures of some layers from the bottom up, clipped to what they are clipped to. A clipped
 * one is hidden with its base.
 */
function pictures(layers: readonly Layer[]) {
  let base: { bitmap: PlacedBitmap | null; hidden: boolean } = { bitmap: null, hidden: false }
  return layers.flatMap((layer) => {
    if (layer.children) {
      base = { bitmap: null, hidden: false }
      return []
    }
    const own = bitmapOf(layer)
    const clipped = layer.clipping && base.bitmap
    const bitmap: PlacedBitmap | null = own && clipped ? clipTo(own, clipped) : own
    const hidden = Boolean(layer.hidden) || Boolean(layer.clipping && base.hidden)
    if (!layer.clipping) base = { bitmap: own, hidden }
    return bitmap ? [{ layer, bitmap, hidden }] : []
  })
}

/** Everything shown in a group as one picture. */
function merge(layers: readonly Layer[]): PlacedBitmap | null {
  const shown = pictures(layers).filter(({ hidden }) => !hidden)
  const own = new Map(shown.map(({ layer, bitmap }) => [layer, bitmap]))
  return flatten(
    layers.flatMap((layer) => {
      if (layer.hidden) return []
      const bitmap = layer.children ? merge(layer.children) : own.get(layer)
      return bitmap ? [{ ...bitmap, opacity: layer.opacity ?? 1 }] : []
    }),
  )
}

const named = (layer: Layer, name: string) =>
  layer.children !== undefined && layer.name?.trim().toLowerCase() === name
const isMarker = (layer: Layer) => !layer.children && /^joint/i.test(layer.name?.trim() ?? '')
const middle = ({ x, y, width, height }: PlacedBitmap): [number, number] => [
  x + width / 2,
  y + height / 2,
]
const digest = ({ x, y, width, height, rgba }: PlacedBitmap) =>
  createHash('sha1').update(`${x},${y},${width},${height}`).update(rgba).digest('hex')

function readRig(root: Layer, { width, height }: { width: number; height: number }): PsdRig {
  const rig: PsdRig = { parts: [], drawings: {}, warnings: [], blocking: [] }
  let order = 0
  const block = (name: string, reason: string) => rig.blocking.push(`“${name}”: ${reason}`)
  const checkBlend = (layers: readonly Layer[]) => {
    for (const layer of layers) {
      if (layer.hidden) continue
      if (layer.blendMode && !['normal', 'pass through'].includes(layer.blendMode)) {
        rig.warnings.push(`“${layer.name}” is drawn with Normal blending`)
      }
      checkBlend(layer.children ?? [])
    }
  }

  // Layers come from the bottom up, and a joint is drawn where its own drawing is in the stack
  const readJoint = (group: Layer, above: string, parent?: string) => {
    const name = group.name?.trim() || 'Joint'
    // Two of a name in one place are told apart by their order
    let key = above + name
    for (let copy = 2; rig.parts.some((part) => part.key === key); copy++)
      key = `${above}${name} ${copy}`
    const children = (group.children ?? []).filter((layer) => !layer.hidden)
    const markers = children.filter(isMarker)
    const artwork = children.filter((layer) => named(layer, 'artwork'))
    const swapGroups = children.filter((layer) => named(layer, 'appearances'))
    if (markers.length > 1) block(name, 'has more than one layer that starts with “joint”')
    if (artwork.length > 1) block(name, 'has more than one Artwork group')
    if (swapGroups.length > 1) block(name, 'has more than one Appearances group')
    const loose = children.filter((layer) => !layer.children && !isMarker(layer))
    const drawn = [...(artwork[0]?.children ?? []), ...loose]
    checkBlend(drawn)
    const drawing = merge(drawn)
    const place = rig.parts.length
    rig.parts.push({ key, name, parent, joint: [0, 0], order: 0, smooth: parent !== undefined })

    for (const layer of children) {
      if (!layer.children || layer === artwork[0] || layer === swapGroups[0]) {
        // Its own drawing is where the joint comes in the stack
        if (layer !== markers[0]) rig.parts[place].order = ++order
        continue
      }
      readJoint(layer, `${key}/`, key)
    }

    // Straight inside Appearances are the drawings, or groups of them for each thing that changes
    const alternatives = (swapGroups[0]?.children ?? []).filter(
      (layer) => !layer.hidden || !layer.children,
    )
    const nested =
      alternatives.length > 0 &&
      alternatives.every(
        (layer) => layer.children?.length && layer.children.every((one) => one.children),
      )
    const swaps = (nested ? alternatives : swapGroups.slice(0, 1)).flatMap((one) => {
      const title = nested ? (one.name?.trim() ?? 'Drawings') : name
      const own = new Map(pictures(one.children ?? []).map(({ layer, bitmap }) => [layer, bitmap]))
      const drawings = (one.children ?? []).flatMap((layer) => {
        const found = layer.children ? merge(layer.children) : own.get(layer)
        const bitmap = found && trim(found)
        const label = layer.name?.trim() || 'Drawing'
        if (!bitmap) {
          block(label, 'has nothing painted on it')
          return []
        }
        const drawing = { key: `${key}/${title}/${label}`, name: label, ...bitmap }
        return [{ hidden: layer.hidden, drawing }]
      })
      if (drawings.length === 0) return []
      // The one that shows in Photoshop, else the one on top, is the usual one
      const shown = drawings.findLast(({ hidden }) => !hidden) ?? drawings[drawings.length - 1]
      const sorted = [shown, ...drawings.filter((one) => one !== shown)]
      return [
        {
          key: `${key}/${title}`,
          name: title,
          drawings: sorted.map(({ drawing }) => drawing),
        },
      ]
    })

    const [marker] = markers
    const mark = marker && bitmapOf(marker)
    const marked = mark && trim(mark)
    if (marker && !marked) block(name, 'has a joint layer with nothing painted on it')
    const own = drawing ?? swaps[0]?.drawings[0]
    if (!marked && !own) block(name, 'needs a painted layer that starts with “joint”')
    const part = rig.parts[place]
    part.joint = marked ? middle(marked) : own ? middle(own) : [0, 0]
    if (part.joint.some((side, axis) => side < 0 || side > [width, height][axis])) {
      rig.warnings.push(`The joint of “${name}” lies outside the picture`)
    }
    if (drawing) {
      part.drawing = drawing
      rig.drawings[key] = digest(drawing)
    }
    if (swaps.length > 0) {
      part.swaps = swaps
      for (const { drawings } of swaps) {
        for (const one of drawings) rig.drawings[one.key] = digest(one)
      }
    }
    if (part.order === 0) part.order = ++order
  }

  const joints = (root.children ?? []).filter((layer) => !layer.hidden)
  for (const layer of joints) {
    if (layer.children) readJoint(layer, '')
    else block(layer.name ?? 'Layer', 'is in Rig but in no joint’s group')
  }
  if (!rig.parts.some(({ drawing, swaps }) => drawing || swaps)) {
    rig.blocking.push('The Rig group has nothing drawn in it')
  }
  return rig
}

/** One colour all over, as the merged picture is in a file saved without “maximize compatibility”. */
const isBlank = (rgba: Uint8Array) => {
  const pixels = new Uint32Array(rgba.buffer, rgba.byteOffset, rgba.length / 4)
  return pixels.every((pixel) => pixel === pixels[0])
}

/** A Photoshop file's size, from its first bytes, as reading the rest makes room for all of it. */
export function photoshopSize(file: Buffer): { width: number; height: number } {
  if (file.length < 26 || file.toString('latin1', 0, 4) !== '8BPS') {
    throw new Error('That file is not a Photoshop file')
  }
  return { width: file.readUInt32BE(18), height: file.readUInt32BE(14) }
}

/** Reads a Photoshop file. Throws an error to show when it cannot be read. */
export function readPhotoshop(file: Buffer): PsdFile {
  let psd: ReturnType<typeof readPsd>
  try {
    psd = readPsd(file, { useImageData: true, skipThumbnail: true, skipLinkedFilesData: true })
  } catch (error) {
    throw new Error(
      `That Photoshop file could not be read: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    )
  }
  const { width, height, children = [], imageData } = psd
  const merged = imageData && bytes(imageData)
  const layers: PsdLayer[] = []
  const walk = (list: readonly Layer[], shown: boolean, opacity = 1, group?: string, path = '') => {
    const own = new Map(pictures(list).map((one) => [one.layer, one]))
    for (const layer of list) {
      const name = layer.name?.trim() || 'Layer'
      if (layer.children) {
        const inner = opacity * (layer.opacity ?? 1)
        walk(layer.children, shown && !layer.hidden, inner, group ?? name, `${path}${name}/`)
        continue
      }
      const picture = own.get(layer)
      const drawn = picture && trim(picture.bitmap)
      if (!drawn) continue
      let key = path + name
      for (let copy = 2; layers.some((one) => one.key === key); copy++)
        key = `${path}${name} ${copy}`
      layers.push({
        ...drawn,
        key,
        name,
        group,
        visible: shown && !picture.hidden,
        opacity: opacity * (layer.opacity ?? 1),
        blend: (layer.blendMode && BLENDS[layer.blendMode]) || 'Normal',
      })
    }
  }
  walk(children, true)
  const rigs = children.filter((layer) => named(layer, 'rig'))
  const rig = rigs.length > 0 ? readRig(rigs[0], { width, height }) : null
  if (rig && rigs.length > 1) rig.blocking.push('Only one group can be named Rig')
  if (rig && children.length > rigs.length)
    rig.warnings.push('Layers outside the Rig group are left out')
  return {
    width,
    height,
    layers,
    flat: merged && !isBlank(merged) ? { x: 0, y: 0, width, height, rgba: merged } : null,
    rig,
  }
}
