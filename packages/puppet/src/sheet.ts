import type { PuppetAppearanceGroup, PuppetBone, PuppetSource } from '@wallpaperx/contracts/puppet'
import { buildMesh, MESH_OPTIONS } from './mesh'

// A character sheet: the parts of a character side by side on one picture, with a bone for each and
// the pose that puts them back together. Made from a Photoshop file or from a picture cut up here.

/** Straight RGBA, rows from the top. */
export interface Bitmap {
  width: number
  height: number
  rgba: Uint8Array
}
/** A bitmap and where its top left corner is on the character. */
export interface PlacedBitmap extends Bitmap {
  x: number
  y: number
}

export interface SheetPart {
  /** What the part is known by when the sheet is made again. */
  key: string
  name: string
  /** The key of the part it hangs on, which comes before it. */
  parent?: string
  /** What it turns around, on the character. */
  joint: readonly [number, number]
  /** Its drawing; without one it is only a joint. */
  drawing?: PlacedBitmap
  /** Drawings that take each other's place, the first one shown. */
  swaps?: {
    key: string
    name: string
    drawings: ({ key: string; name: string } & PlacedBitmap)[]
  }[]
  /** How far to the front it is drawn. */
  order: number
  /** Leaves the part next to its joint with what it hangs on, so the two don't come apart. */
  smooth?: boolean
}

export interface CharacterSheet {
  sheet: Bitmap
  source: PuppetSource
  /** The bone of each part, by key. */
  bones: Record<string, number>
}

/** Room around each drawing, for the mesh to go past it without reaching the next. */
const GAP = 16

/** The smallest box around what is drawn on a bitmap, or null when nothing is. */
export function trim(bitmap: PlacedBitmap): PlacedBitmap | null {
  const { width, height, rgba } = bitmap
  let [left, top, right, bottom] = [width, height, -1, -1]
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (rgba[(y * width + x) * 4 + 3] === 0) continue
      left = Math.min(left, x)
      right = Math.max(right, x)
      top = Math.min(top, y)
      bottom = Math.max(bottom, y)
    }
  }
  if (right < 0) return null
  if (left === 0 && top === 0 && right === width - 1 && bottom === height - 1) return bitmap
  const [w, h] = [right - left + 1, bottom - top + 1]
  const cut = new Uint8Array(w * h * 4)
  for (let row = 0; row < h; row++) {
    const from = ((top + row) * width + left) * 4
    cut.set(rgba.subarray(from, from + w * 4), row * w * 4)
  }
  return { x: bitmap.x + left, y: bitmap.y + top, width: w, height: h, rgba: cut }
}

/** Places boxes in rows, the tallest first, in about a square. */
function pack(boxes: readonly { width: number; height: number }[], largest: number) {
  const area = boxes.reduce((sum, { width, height }) => sum + (width + GAP) * (height + GAP), 0)
  const widest = Math.max(...boxes.map(({ width }) => width)) + GAP * 2
  for (let width = Math.max(widest, Math.ceil(Math.sqrt(area) * 1.05)); ; width *= 1.25) {
    const side = Math.min(largest, Math.ceil(width / 4) * 4)
    const places: { x: number; y: number }[] = []
    let [x, y, row] = [GAP, GAP, 0]
    const byHeight = boxes
      .map((box, index) => ({ ...box, index }))
      .toSorted((a, b) => b.height - a.height)
    for (const { width: w, height: h, index } of byHeight) {
      if (x + w + GAP > side && x > GAP) {
        x = GAP
        y += row + GAP
        row = 0
      }
      places[index] = { x, y }
      x += w + GAP
      row = Math.max(row, h)
    }
    const height = Math.ceil((y + row + GAP) / 4) * 4
    if (height <= largest && widest <= largest) return { width: side, height, places }
    if (side >= largest) throw new Error('The parts don’t fit on one sheet; make them smaller')
  }
}

/**
 * A bone puts one drawing of the sheet in its place, so swapped drawings that come on top of a
 * part's own, such as the eyes of a face, get bones of their own at the same joint.
 */
function apart(part: SheetPart): SheetPart[] {
  const { swaps = [], ...rest } = part
  const [first, ...others] = part.drawing ? [undefined, ...swaps] : swaps
  return [
    { ...rest, ...(first && { swaps: [first] }) },
    ...others.flatMap((group, index) =>
      group
        ? [
            {
              key: group.key,
              name: group.name === part.name ? `${part.name} drawings` : group.name,
              parent: part.key,
              joint: part.joint,
              swaps: [group],
              order: part.order + (index + 1) / (others.length + 1),
            },
          ]
        : [],
    ),
  ]
}

/** Lays the parts of a character out on a sheet, and makes the puppet that puts them together. */
export function makeSheet(
  given: readonly SheetPart[],
  { width, height }: { width: number; height: number },
  { texture, largest, detail = 48 }: { texture: string; largest: number; detail?: number },
): CharacterSheet {
  const parts = given.flatMap(apart)
  const pieces = parts.flatMap((part, owner) => [
    ...(part.drawing ? [{ owner, bitmap: part.drawing, swap: undefined }] : []),
    ...(part.swaps ?? []).flatMap((group, at) =>
      group.drawings.map((drawing) => ({ owner, bitmap: drawing, swap: { at, drawing } })),
    ),
  ])
  if (pieces.length === 0) throw new Error('There is nothing drawn on this character')
  const layout = pack(
    pieces.map(({ bitmap }) => bitmap),
    largest,
  )
  const sheet: Bitmap = {
    width: layout.width,
    height: layout.height,
    rgba: new Uint8Array(layout.width * layout.height * 4),
  }
  pieces.forEach(({ bitmap }, index) => {
    const { x, y } = layout.places[index]
    for (let row = 0; row < bitmap.height; row++) {
      const from = row * bitmap.width * 4
      sheet.rgba.set(
        bitmap.rgba.subarray(from, from + bitmap.width * 4),
        ((y + row) * sheet.width + x) * 4,
      )
    }
  })

  // Counted from the sheet's middle with Y up, as a puppet is
  const onSheet = ([x, y]: readonly [number, number]) =>
    [x - sheet.width / 2, sheet.height / 2 - y] as const
  const onCharacter = ([x, y]: readonly [number, number]) =>
    [x - width / 2, height / 2 - y] as const
  const place = new Map(parts.map(({ key }, index) => [key, index]))
  const homes = parts.map((part, owner) => {
    const first = pieces.findIndex((piece) => piece.owner === owner)
    if (first < 0) return onCharacter(part.joint)
    const { bitmap } = pieces[first]
    const { x, y } = layout.places[first]
    return onSheet([x + part.joint[0] - bitmap.x, y + part.joint[1] - bitmap.y])
  })
  const parentOf = ({ parent }: SheetPart) =>
    parent === undefined ? -1 : (place.get(parent) ?? -1)
  const fronts = parts
    .map((_, index) => index)
    .toSorted((a, b) => parts[a].order - parts[b].order || a - b)
  const bones = parts.map((part, index): PuppetBone => ({
    id: index + 1,
    name: part.name,
    origin: [...homes[index], 0],
    angles: [0, 0, 0],
    parent: parentOf(part),
    priority: fronts.indexOf(index),
  }))

  const alpha = new Uint8Array(sheet.width * sheet.height)
  for (let pixel = 0; pixel < alpha.length; pixel++) alpha[pixel] = sheet.rgba[pixel * 4 + 3]
  const regions = pieces.map(({ bitmap }, index) => ({
    x: layout.places[index].x - GAP / 2,
    y: layout.places[index].y - GAP / 2,
    width: bitmap.width + GAP,
    height: bitmap.height + GAP,
  }))
  const mesh = buildMesh(
    { width: sheet.width, height: sheet.height, alpha, regions },
    { ...MESH_OPTIONS, detail },
  )

  const groups = parts.flatMap((part, owner) =>
    (part.swaps ?? []).map((group, at): PuppetAppearanceGroup => {
      const own = pieces.flatMap((piece, index) =>
        piece.owner === owner && piece.swap?.at === at ? [{ ...piece, index }] : [],
      )
      const [first] = own
      const moved = ({ bitmap, index }: (typeof own)[number]) =>
        [layout.places[index].x - bitmap.x, layout.places[index].y - bitmap.y] as const
      return {
        id: 0,
        name: group.name,
        reference: 1,
        default: 1,
        type: 'mesh',
        vertexislands: [],
        sourceislands: [],
        appearances: own.map((piece, order) => ({
          id: order + 1,
          name: piece.swap?.drawing.name ?? '',
          key: piece.swap?.drawing.key,
          offset: [0, 1].map((axis) => moved(piece)[axis] - moved(first)[axis]),
          vertexislands: [piece.index + 1],
        })),
      }
    }),
  )

  return {
    sheet,
    bones: Object.fromEntries(parts.map(({ key }, index) => [key, index + 1])),
    source: {
      version: 'PUED0003',
      skinning: true,
      materialbasedirectory: 'materials/',
      puppet: {
        texture: `../materials/${texture}`,
        material: texture,
        ...mesh,
        vertexislands: pieces.map(({ owner, swap }, index) => ({
          id: index + 1,
          name: swap ? `${parts[owner].name}: ${swap.drawing.name}` : parts[owner].name,
        })),
        vertices: mesh.vertices.map((vertex) => {
          const { owner, swap } = pieces[(vertex.vertexisland ?? 1) - 1]
          const [part, parent] = [parts[owner], parentOf(parts[owner])]
          const own = owner + 1
          if (!part.smooth || parent < 0) {
            return { ...vertex, indices: [own, own, own, own], weights: [1, 0, 0, 0] }
          }
          // Where the part is drawn on the sheet, moved to where the first drawing is
          const shift = swap ? groupShift(groups, vertex.vertexisland ?? 0) : [0, 0]
          const away = Math.hypot(
            vertex.position[0] - shift[0] - homes[owner][0],
            vertex.position[1] + shift[1] - homes[owner][1],
          )
          const { bitmap } = pieces[(vertex.vertexisland ?? 1) - 1]
          const near = Math.max(0, 1 - away / (Math.min(bitmap.width, bitmap.height) * 0.35))
          const share = 0.5 * near * near * (3 - 2 * near)
          return {
            ...vertex,
            indices: [own, parent + 1, own, own],
            weights: [1 - share, share, 0, 0],
          }
        }),
        bones,
        // Each bone from its place on the sheet to its place on the character
        referencepose: parts.map((part, index) => {
          const parent = parentOf(part)
          const [to, from] = [onCharacter(part.joint), homes[index]]
          const [above, home] =
            parent < 0
              ? [
                  [0, 0],
                  [0, 0],
                ]
              : [onCharacter(parts[parent].joint), homes[parent]]
          const [x, y] = [0, 1].map((axis) => to[axis] - above[axis] - (from[axis] - home[axis]))
          return {
            id: index + 1,
            transform: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, 0, 1],
            alpha: 1,
          }
        }),
        appearancegroups: groups.map((group, index) => ({ ...group, id: index + 1 })),
      },
      animations: [],
    },
  }
}

const groupShift = (groups: readonly PuppetAppearanceGroup[], island: number) =>
  groups
    .flatMap(({ appearances }) => appearances)
    .find(({ vertexislands }) => vertexislands?.includes(island))?.offset ?? [0, 0]

type Owned = { id?: number }

/**
 * Takes what was made for a sheet's puppet over to the puppet of the sheet made again: motions,
 * settings, names, moved joints, points and bones added by hand. `before` says which bone each part
 * had, and `homes` where its joint was on the sheet to begin with. The answer says which bone it has
 * now, with what could not come along.
 */
export function carryOver(
  old: PuppetSource,
  before: Record<string, number>,
  next: CharacterSheet,
  homes: Record<string, readonly number[]> = {},
): { source: PuppetSource; bones: Record<string, number>; lost: string[] } {
  const lost: string[] = []
  const fresh = next.source.puppet
  // Bones keep the ids motions know them by; new ones get ids nothing had
  let free = Math.max(0, ...old.puppet.bones.map(({ id }, index) => id ?? index)) + 1
  const ids = new Map<number, number>()
  for (const [key, id] of Object.entries(next.bones)) ids.set(id, before[key] ?? free++)
  const kept = new Map(old.puppet.bones.map((bone, index) => [bone.id ?? index, bone]))
  const known = new Set(ids.values())
  const ofPart = new Set(Object.values(before))
  const bones = fresh.bones.map((bone) => {
    const id = ids.get(bone.id ?? 0) ?? bone.id
    const own = id === undefined ? undefined : kept.get(id)
    const key = Object.keys(before).find((one) => before[one] === id)
    const home = key === undefined ? undefined : homes[key]
    return {
      ...bone,
      id,
      ...(own?.name && { name: own.name }),
      // As far from where the drawing has its joint as it was moved
      ...(own &&
        home && { origin: bone.origin.map((part, axis) => part + own.origin[axis] - home[axis]) }),
      ...(own?.constraints && { constraints: own.constraints }),
      ...(own?.blendrules && { blendrules: own.blendrules }),
      ...(own?.priorityoffset && { priorityoffset: own.priorityoffset }),
    }
  })
  // A bone added by hand stays where it was from the one it hangs on
  const pending: PuppetBone[] = []
  for (const [index, bone] of old.puppet.bones.entries()) {
    const id = bone.id ?? index
    if (ofPart.has(id)) continue
    const above = old.puppet.bones[bone.parent ?? -1]
    const aboveId = above && (above.id ?? bone.parent)
    const all = [...bones, ...pending]
    const parent = all.findIndex((one) => one.id === aboveId)
    if (above && parent < 0) {
      lost.push(`The bone “${bone.name || id}” hung on a part that is gone`)
      continue
    }
    const from = above
      ? all[parent].origin.map((part, axis) => part - above.origin[axis])
      : [0, 0, 0]
    pending.push({
      ...bone,
      id,
      parent,
      origin: bone.origin.map((part, axis) => part + from[axis]),
    })
    known.add(id)
  }
  if (pending.length > 0) lost.push('Weights painted for bones added by hand')
  if (old.puppet.blendshapes?.length) lost.push('Shapes, whose points the new mesh doesn’t have')
  if (old.puppet.clippingmasks?.length)
    lost.push('Clipping masks, which were painted on the old sheet')
  const known2 = <T extends Owned>(list: readonly T[] | undefined) =>
    list?.filter(({ id }) => id === undefined || known.has(id))
  const groups = fresh.appearancegroups ?? []
  const sameGroup = (id: number) => {
    const name = old.puppet.appearancegroups?.find((group) => group.id === id)?.name
    return groups.find((group) => group.name === name)
  }
  return {
    lost,
    bones: Object.fromEntries(
      Object.entries(next.bones).map(([key, id]) => [key, ids.get(id) ?? id]),
    ),
    source: {
      ...next.source,
      puppet: {
        ...fresh,
        bones: [...bones, ...pending],
        vertices: fresh.vertices.map((vertex) => ({
          ...vertex,
          indices: vertex.indices?.map((id) => ids.get(id) ?? id),
        })),
        referencepose: fresh.referencepose?.map((pose) => ({
          ...pose,
          id: ids.get(pose.id) ?? pose.id,
        })),
        controllers: known2(old.puppet.controllers),
        attachments: old.puppet.attachments?.filter(({ parent }) => known.has(parent)),
      },
      animations: old.animations?.map((animation) => ({
        ...animation,
        expressionchannels: undefined,
        bones: known2(animation.bones),
        controllers: known2(animation.controllers),
        blendrules: animation.blendrules?.filter(
          ({ id, target }) => known.has(id) && known.has(target),
        ),
        appearanceselections: animation.appearanceselections?.flatMap((selection) => {
          const group = sameGroup(selection.group)
          const names = old.puppet.appearancegroups?.find(({ id }) => id === selection.group)
          if (!group) return []
          const keys = selection.keys?.flatMap((key) => {
            const name = names?.appearances.find(({ id }) => id === key.appearance)?.name
            const same = group.appearances.find((one) => one.name === name)
            return same ? [{ ...key, appearance: same.id }] : []
          })
          return [{ ...selection, group: group.id, keys }]
        }),
      })),
    },
  }
}
