import type { PuppetBody, PuppetVertex } from '@wallpaperx/contracts/puppet'
import { restSkeleton } from './skeleton'

// The mesh of a picture: a grid of squares over what is not see-through, apart for each separate
// drawing, and which bones move each of its points.

export interface PuppetPicture {
  width: number
  height: number
  /** How opaque each pixel is, rows from the top. */
  alpha: ArrayLike<number>
  /**
   * Where each drawing is, when that is known: each is one piece of the mesh, numbered from 1, even
   * when it falls apart. Without it, what touches is a drawing.
   */
  regions?: readonly { x: number; y: number; width: number; height: number }[]
}

export interface MeshOptions {
  /** Squares along the picture's longer side. */
  detail: number
  /** How far past the drawing the mesh goes, in pixels. */
  padding: number
  /** Leaves out what is see-through inside a drawing. */
  holes: boolean
}

export const MESH_OPTIONS: MeshOptions = { detail: 32, padding: 4, holes: true }

// Pixels this faint are dirt left from cutting a picture out
const OPAQUE = 12
/** Editing gets slow past this, as in Wallpaper Engine. */
export const MAX_EDITED_VERTICES = 6000

/**
 * The number of the drawing each pixel belongs to, or 0. It looks at the picture in steps of `step`
 * pixels, so a large one takes no longer.
 */
function drawingsOf(
  { width, height, alpha, regions }: PuppetPicture,
  { padding, holes }: MeshOptions,
) {
  const step = Math.max(1, Math.floor(Math.max(width, height) / 1024))
  const [w, h] = [Math.ceil(width / step), Math.ceil(height / step)]
  const solid = new Uint8Array(w * h)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (alpha[y * width + x] > OPAQUE) solid[Math.floor(y / step) * w + Math.floor(x / step)] = 1
    }
  }
  // Grown on each axis in turn
  const reach = Math.ceil(padding / step)
  const grow = (from: Uint8Array, along: number, across: number, stride: number, line: number) => {
    const to = new Uint8Array(from.length)
    for (let row = 0; row < across; row++) {
      let last = -Infinity
      const at = (index: number) => row * line + index * stride
      for (let index = 0; index < along; index++) {
        if (from[at(index)]) last = index
        if (index - last <= reach) to[at(index)] = 1
      }
      last = Infinity
      for (let index = along - 1; index >= 0; index--) {
        if (from[at(index)]) last = index
        if (last - index <= reach) to[at(index)] = 1
      }
    }
    return to
  }
  const grown = reach > 0 ? grow(grow(solid, w, h, 1, w), h, w, w, 1) : solid

  const labels = new Int32Array(w * h)
  const fill = (start: number, label: number, open: (index: number) => boolean) => {
    const queue = [start]
    labels[start] = label
    for (let index = queue.pop(); index !== undefined; index = queue.pop()) {
      const x = index % w
      for (const next of [
        x > 0 ? index - 1 : -1,
        x < w - 1 ? index + 1 : -1,
        index - w,
        index + w,
      ]) {
        if (next < 0 || next >= labels.length || labels[next] !== 0 || !open(next)) continue
        labels[next] = label
        queue.push(next)
      }
    }
  }
  if (!holes) {
    // What cannot be reached from the edge is inside a drawing
    for (let index = 0; index < labels.length; index++) {
      const [x, y] = [index % w, Math.floor(index / w)]
      if (x > 0 && y > 0 && x < w - 1 && y < h - 1) continue
      if (!labels[index] && !grown[index]) fill(index, -1, (next) => !grown[next])
    }
    for (let index = 0; index < labels.length; index++) grown[index] = labels[index] ? 0 : 1
    labels.fill(0)
  }
  if (regions) {
    for (const [index, region] of regions.entries()) {
      const [left, top] = [region.x, region.y].map((side) => Math.max(0, Math.floor(side / step)))
      const right = Math.min(w, Math.ceil((region.x + region.width) / step))
      const bottom = Math.min(h, Math.ceil((region.y + region.height) / step))
      for (let y = top; y < bottom; y++) {
        for (let x = left; x < right; x++) if (grown[y * w + x]) labels[y * w + x] = index + 1
      }
    }
    return { labels, step, w, h }
  }
  let count = 0
  for (let index = 0; index < labels.length; index++) {
    if (grown[index] && !labels[index]) fill(index, ++count, (next) => grown[next] === 1)
  }
  return { labels, step, w, h }
}

/** A grid over each drawing of a picture, with no bones yet. */
export function buildMesh(
  picture: PuppetPicture,
  options: MeshOptions = MESH_OPTIONS,
): Pick<PuppetBody, 'vertices' | 'faces' | 'vertexislands'> {
  const { width, height } = picture
  const { labels, step, w, h } = drawingsOf(picture, options)
  const size = Math.max(4, Math.max(width, height) / options.detail)
  const [columns, rows] = [Math.ceil(width / size), Math.ceil(height / size)]
  const vertices: PuppetVertex[] = []
  const faces: number[][] = []
  const known = new Map<string, number>()
  const vertex = (island: number, x: number, y: number) => {
    const [px, py] = [Math.min(width, x), Math.min(height, y)]
    const key = `${island}:${px.toFixed(2)}:${py.toFixed(2)}`
    const found = known.get(key)
    if (found !== undefined) return found
    known.set(key, vertices.length)
    vertices.push({
      id: vertices.length + 1,
      position: [px - width / 2, height / 2 - py, 0],
      offset: [0, 0, 0],
      uvs: [px / width, py / height],
      indices: [0, 0, 0, 0],
      weights: [1, 0, 0, 0],
      vertexisland: island,
    })
    return vertices.length - 1
  }
  const islands = new Set<number>()
  // A square that two drawings share is cut up, so neither takes pixels of the other along
  const add = (left: number, top: number, side: number, only: number, depth: number) => {
    const found = new Set<number>()
    const [x1, y1] = [
      Math.min(w, Math.ceil((left + side) / step)),
      Math.min(h, Math.ceil((top + side) / step)),
    ]
    for (let y = Math.floor(top / step); y < y1; y++) {
      for (let x = Math.floor(left / step); x < x1; x++) {
        if (labels[y * w + x]) found.add(labels[y * w + x])
      }
    }
    for (const island of found) {
      if (only && island !== only) continue
      if (found.size > 1 && depth < 3) {
        for (const [dx, dy] of [
          [0, 0],
          [1, 0],
          [0, 1],
          [1, 1],
        ]) {
          add(left + (dx * side) / 2, top + (dy * side) / 2, side / 2, island, depth + 1)
        }
        continue
      }
      const [a, b, c, d] = [
        vertex(island, left, top + side),
        vertex(island, left + side, top + side),
        vertex(island, left + side, top),
        vertex(island, left, top),
      ]
      islands.add(island)
      faces.push([a, b, c], [a, c, d])
    }
  }
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) add(column * size, row * size, size, 0, 0)
  }
  return { vertices, faces, vertexislands: [...islands].map((id) => ({ id })) }
}

const distanceTo = (
  [x, y]: ArrayLike<number> & Iterable<number>,
  a: ArrayLike<number>,
  b: ArrayLike<number>,
) => {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]]
  const along = Math.min(
    1,
    Math.max(0, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1)),
  )
  return Math.hypot(x - a[0] - along * dx, y - a[1] - along * dy)
}

/** Gives every point to the bones nearest to it, and a separate piece to the bones on it. */
export function autoWeights(body: PuppetBody): PuppetBody {
  const { bones, vertices } = body
  if (bones.length === 0) return body
  const { parents } = restSkeleton({ ...body, referencepose: [] })
  const pieces = new Map<number, { box: number[]; bones: number[] }>()
  for (const { vertexisland = 0, position } of vertices) {
    const piece = pieces.get(vertexisland) ?? {
      box: [Infinity, Infinity, -Infinity, -Infinity],
      bones: [],
    }
    const { box } = piece
    pieces.set(vertexisland, {
      ...piece,
      box: [
        Math.min(box[0], position[0]),
        Math.min(box[1], position[1]),
        Math.max(box[2], position[0]),
        Math.max(box[3], position[1]),
      ],
    })
  }
  for (const [bone, { origin }] of bones.entries()) {
    // The smallest piece the bone is on, as a large one can lie around it
    const on = [...pieces.values()]
      .filter(
        ({ box }) =>
          origin[0] >= box[0] && origin[1] >= box[1] && origin[0] <= box[2] && origin[1] <= box[3],
      )
      .toSorted(
        (a, b) =>
          (a.box[2] - a.box[0]) * (a.box[3] - a.box[1]) -
          (b.box[2] - b.box[0]) * (b.box[3] - b.box[1]),
      )
    on[0]?.bones.push(bone)
  }
  const ends = bones.map((bone, index) =>
    bones.filter((_, child) => parents[child] === index).map(({ origin }) => origin),
  )
  const id = (bone: number) => bones[bone].id ?? bone
  return {
    ...body,
    vertices: vertices.map((vertex) => {
      const own = pieces.get(vertex.vertexisland ?? 0)?.bones ?? []
      const candidates = own.length > 0 ? own : bones.map((_, bone) => bone)
      const nearest = candidates
        .map((bone) => {
          const { origin } = bones[bone]
          const distance = Math.min(
            Math.hypot(vertex.position[0] - origin[0], vertex.position[1] - origin[1]),
            ...ends[bone].map((end) => distanceTo(vertex.position, origin, end)),
          )
          return { bone, distance }
        })
        .toSorted((a, b) => a.distance - b.distance)
        .slice(0, 4)
      // Close to one bone it moves with that alone, and halfway between two with both
      const closest = Math.max(nearest[0].distance, 1)
      const pulls = nearest.map(({ distance }) => {
        const pull = (closest / Math.max(distance, 1)) ** 4
        return pull < 0.05 ? 0 : pull
      })
      const total = pulls.reduce((sum, pull) => sum + pull, 0)
      return {
        ...vertex,
        indices: [0, 1, 2, 3].map((slot) => id(nearest[slot]?.bone ?? nearest[0].bone)),
        weights: [0, 1, 2, 3].map((slot) => (pulls[slot] ?? 0) / total),
      }
    }),
  }
}

/** A new puppet for a picture: its mesh, and one bone in the middle that holds all of it. */
export function newPuppet(
  texture: string,
  picture: PuppetPicture,
  options: MeshOptions = MESH_OPTIONS,
) {
  const mesh = buildMesh(picture, options)
  return {
    version: 'PUED0003' as const,
    skinning: true,
    materialbasedirectory: 'materials/',
    puppet: {
      texture: `../materials/${texture}`,
      material: texture,
      ...mesh,
      vertices: mesh.vertices.map((vertex) => ({ ...vertex, indices: [1, 1, 1, 1] })),
      bones: [{ id: 1, name: 'Root', origin: [0, 0, 0], angles: [0, 0, 0], parent: -1 }],
    },
    animations: [],
  }
}
