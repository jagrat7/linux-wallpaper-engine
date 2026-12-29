import {
  PuppetSource,
  type PuppetAnimation,
  type PuppetBody,
  type PuppetBone,
  type PuppetConstraints,
  type PuppetExpression,
} from '@wallpaperx/contracts/puppet'
import { Schema } from 'effect'
import { axisKeys, loopKeys, sampleKeys, smoothSamples } from './keys'
import { invert, multiply, placed, transform, type Matrix } from './matrix'
import type {
  ModelChain,
  ModelClip,
  ModelController,
  ModelData,
  ModelMask,
  ModelMorph,
  ModelRule,
} from './model'
import { boneId, restSkeleton, skinPoint, type RestSkeleton } from './skeleton'

// Compiles a puppet's source into what Wallpaper Engine's compiler makes of one
// (resourcecompiler64.exe FUN_14000e2c0). Fields and rules: docs/re/formats/puppet-source.md

/** Ten minutes at 60 frames a second. */
const MAX_FRAMES = 36_000

const decode = Schema.decodeUnknownSync(Schema.fromJsonString(PuppetSource))

/** Reads a `_puppet.json`. Throws an error to show when it is not one. */
export function parsePuppet(source: string): PuppetSource {
  try {
    return decode(source)
  } catch {
    throw new Error('That file is not a puppet saved by Wallpaper Engine’s editor')
  }
}

/** A painted mask: how white each of its pixels is, rows from the top. */
export interface PaintedMask {
  width: number
  height: number
  data: ArrayLike<number>
}

export interface CompileOptions {
  /** The picture's size in pixels, which appearances on it are counted in. */
  size?: readonly [number, number]
  /** Reads a clipping mask's picture; one that isn't there clips nothing. */
  mask?: (texture: string) => PaintedMask | null
}

export interface CompiledPuppet {
  model: ModelData
  /** The picture, relative to the project folder and without its extension. */
  texture: string
  /** The material JSON the source names, relative to the project folder. */
  material: string
  /** The source's vertex that each of the mesh's is, by its place in the list. */
  sources: number[]
}

export function compilePuppet(source: PuppetSource, options: CompileOptions = {}): CompiledPuppet {
  const { puppet, animations = [], materialbasedirectory = 'materials/models/' } = source
  const rest = restSkeleton(puppet)
  if (animations.some(({ length }) => !(length >= 0 && length <= MAX_FRAMES))) {
    throw new Error('The puppet has an animation that is too long')
  }
  const texture = puppet.texture.replace(/^(\.\.\/)+/, '')
  const material = `${materialbasedirectory}${puppet.material ?? texture.split('/').at(-1)}.json`

  const priorities = priorityOf(puppet, rest)
  const mesh = buildMesh(puppet, rest, priorities, options)
  const morphs = [...blendShapes(puppet, mesh, rest), ...mesh.appearances.map(({ morph }) => morph)]
  const rules = puppet.bones.flatMap((owner, bone): ModelRule[] =>
    ruleTargets(owner).flatMap(({ target, placeOnly }) => {
      const at = rest.place.get(target)
      return at === undefined || at === bone ? [] : [{ bone, target: at, placeOnly }]
    }),
  )
  const chains = chainsOf(puppet, rest)
  const controllers = controllersOf(puppet, rest, chains)
  const model: ModelData = {
    puppet: true,
    meshes: [
      {
        material,
        positions: mesh.positions,
        uvs: mesh.uvs,
        indices: mesh.indices,
        joints: mesh.joints,
        weights: mesh.weights,
        parts: mesh.parts,
        ...(mesh.masks.length > 0 && { masks: mesh.masks }),
      },
    ],
    bones: puppet.bones.map(({ name = '', constraints }, index) => ({
      name,
      parent: rest.parents[index],
      matrix: rest.local[index],
      physics: physicsOf(constraints, index, puppet, rest),
    })),
    priorities,
    ...(controllers.length > 0 && { controllers }),
    ...(chains.length > 0 && { chains }),
    ...(rules.length > 0 && { rules }),
    ...(morphs.length > 0 && { morphs }),
    ...(puppet.referencepose?.length && {
      unposed: { matrices: rest.bindLocal, positions: mesh.unposed },
    }),
    attachments: (puppet.attachments ?? []).flatMap(({ name, parent, transform: matrix }) => {
      const bone = rest.place.get(parent)
      return bone === undefined || !name ? [] : [{ bone, name, matrix }]
    }),
    clips: animations.map((animation) =>
      compileClip(animation, puppet, rest, { rules, controllers, morphs, mesh }),
    ),
  }
  return { texture, material, model, sources: mesh.sources }
}

// ── Mesh ───────────────────────────────────────────────────────────────────

/** Each bone's place in the drawing order times a hundred, and its own and its parents' offsets. */
function priorityOf({ bones }: PuppetBody, { parents }: RestSkeleton): number[] {
  const order = bones
    .map(({ priority }, index) => ({ index, priority: priority ?? index }))
    .toSorted((a, b) => a.priority - b.priority || a.index - b.index)
  const offsets: number[] = []
  for (const [index, { priorityoffset = 0 }] of bones.entries()) {
    offsets.push(priorityoffset + (offsets[parents[index]] ?? 0))
  }
  return bones.map(
    (_, index) => order.findIndex((bone) => bone.index === index) * 100 + offsets[index],
  )
}

/** The separate piece of the mesh each vertex is in: as the source says, else by what joins it. */
export function islandsOf({ vertices, faces }: Pick<PuppetBody, 'vertices' | 'faces'>): number[] {
  if (vertices.every(({ vertexisland }) => vertexisland !== undefined)) {
    return vertices.map(({ vertexisland = 0 }) => vertexisland)
  }
  const joined = vertices.map((_, index) => index)
  const root = (index: number): number => {
    let at = index
    while (joined[at] !== at) at = joined[at] = joined[joined[at]]
    return at
  }
  for (const face of faces) {
    for (const vertex of face) joined[root(vertex)] = root(face[0])
  }
  const names = new Map<number, number>()
  return joined.map((_, index) => {
    const top = root(index)
    if (!names.has(top)) names.set(top, names.size + 1)
    return names.get(top) ?? 0
  })
}

interface Mesh {
  positions: number[]
  unposed: number[]
  uvs: number[]
  indices: number[]
  joints: number[]
  weights: number[]
  sources: number[]
  parts: { bone: number; first: number; count: number }[]
  masks: ModelMask[]
  /** Where each source vertex went, by id; one that several appearances share, in each of them. */
  byId: Map<number, number[]>
  /** What takes the default drawing's place with another one. */
  appearances: { group: number; appearance: number; morph: ModelMorph }[]
}

function buildMesh(
  puppet: PuppetBody,
  rest: RestSkeleton,
  priorities: number[],
  { size, mask: readMask }: CompileOptions,
): Mesh {
  const { vertices, faces, vertexislands = [], clippingmasks = [] } = puppet
  const islands = islandsOf(puppet)
  const skin = rest.world.map((matrix, index) => multiply(matrix, invert(rest.bind[index])))
  const onIsland = puppet.referencepose?.length ? bonesOnIslands(puppet, islands, rest) : null

  // What each piece is drawn as: once, unless its drawings share it
  interface Drawing {
    island: number
    faces: (readonly number[])[]
    /** Moves the picture on the mesh, as a share of the picture. */
    shift: readonly [number, number]
    /** Moves the mesh, in pixels with Y up. */
    move: readonly [number, number]
    appearance?: { group: number; id: number; shown: boolean }
  }
  const byIsland = new Map<number, (readonly number[])[]>()
  for (const face of faces) {
    if (face.length !== 3 || face.some((vertex) => !vertices[vertex])) continue
    const island = islands[face[0]]
    byIsland.set(island, [...(byIsland.get(island) ?? []), face])
  }
  const drawings = new Map<number, Drawing[]>()
  for (const group of puppet.appearancegroups ?? []) {
    for (const { id, offset, vertexislands: own = [] } of group.appearances) {
      const appearance = { group: group.id, id, shown: id === group.default }
      const [x, y] = offset
      for (const island of group.type === 'uv' ? (group.vertexislands ?? []) : own) {
        const drawing: Drawing = {
          island,
          faces: byIsland.get(island) ?? [],
          shift: group.type === 'uv' && size ? [x / size[0], y / size[1]] : [0, 0],
          move: group.type === 'uv' ? [0, 0] : [-x, y],
          appearance,
        }
        drawings.set(island, [...(drawings.get(island) ?? []), drawing])
      }
    }
  }

  const mesh: Mesh = {
    positions: [],
    unposed: [],
    uvs: [],
    indices: [],
    joints: [],
    weights: [],
    sources: [],
    parts: [],
    masks: [],
    byId: new Map(),
    appearances: [],
  }
  const parts: { bone: number; island: number; indices: number[] }[] = []
  const swaps: { group: number; id: number; shown: boolean; vertices: number[] }[] = []
  for (const [island, own] of byIsland) {
    for (const drawing of drawings.get(island) ?? [
      { island, faces: own, shift: [0, 0], move: [0, 0] } satisfies Drawing,
    ]) {
      const placedAt = new Map<number, number>()
      const add = (index: number) => {
        const known = placedAt.get(index)
        if (known !== undefined) return known
        const vertex = vertices[index]
        const at = mesh.positions.length / 3
        placedAt.set(index, at)
        const point = vertex.position.map(
          (part, axis) => part + (vertex.offset?.[axis] ?? 0) + (drawing.move[axis] ?? 0),
        )
        const joints = (vertex.indices ?? [0, 0, 0, 0]).map((id) => rest.place.get(id) ?? 0)
        const shares = [...(vertex.weights ?? [1, 0, 0, 0])]
        mesh.unposed.push(...point)
        mesh.positions.push(
          ...skinPoint(
            skin,
            point,
            joints,
            poseShares(joints, shares, onIsland?.get(drawing.island)),
          ),
        )
        mesh.uvs.push(vertex.uvs[0] + drawing.shift[0], vertex.uvs[1] + drawing.shift[1])
        mesh.joints.push(...joints)
        mesh.weights.push(...shares)
        mesh.sources.push(index)
        const id = vertex.id ?? index
        mesh.byId.set(id, [...(mesh.byId.get(id) ?? []), at])
        return at
      }
      // The triangles each bone holds most of are a part of their own, drawn in that bone's order
      const byBone = new Map<number, number[]>()
      for (const face of drawing.faces) {
        const corners = face.map(add)
        const held = new Map<number, number>()
        for (const corner of corners) {
          for (let slot = corner * 4; slot < corner * 4 + 4; slot++) {
            const joint = mesh.joints[slot]
            held.set(joint, (held.get(joint) ?? 0) + mesh.weights[slot])
          }
        }
        const [bone] = [...held].toSorted((a, b) => b[1] - a[1] || a[0] - b[0])[0]
        const own = byBone.get(bone) ?? []
        own.push(...corners)
        byBone.set(bone, own)
      }
      if (byBone.size === 0) continue
      for (const [bone, indices] of byBone) parts.push({ bone, island, indices })
      if (drawing.appearance)
        swaps.push({ ...drawing.appearance, vertices: [...placedAt.values()] })
    }
  }

  // Later bones are drawn over earlier ones
  parts.sort((a, b) => priorities[a.bone] - priorities[b.bone])
  for (const { bone, indices } of parts) {
    mesh.parts.push({ bone, first: mesh.indices.length, count: indices.length })
    for (const index of indices) mesh.indices.push(index)
  }
  for (const { id, clippingmaskid, clippingmaskblendmode } of vertexislands) {
    const source = clippingmasks.find((mask) => mask.id === clippingmaskid)
    const painted = source && readMask?.(source.texture)
    if (!source || !painted) continue
    const clipped = parts.flatMap((part, index) => (part.island === id ? [index] : []))
    const by = parts.flatMap((part, index) =>
      part.island !== id && isPainted(painted, mesh.uvs, part.indices) ? [index] : [],
    )
    if (clipped.length === 0) continue
    mesh.masks.push({
      id: source.id,
      texture: source.texture,
      invert: source.invert ?? false,
      hide: source.hidemaskgeometry ?? false,
      additive: clippingmaskblendmode === 'additive',
      clipped,
      by,
    })
  }

  hideOthers(mesh, swaps)
  return mesh
}

/**
 * The bones on each piece of the mesh. The reference pose moves a piece with those alone, so what
 * another piece's bone holds of it stays with it (resourcecompiler64.exe 0x140019330).
 */
function bonesOnIslands(
  { vertices, faces }: PuppetBody,
  islands: number[],
  { bind }: RestSkeleton,
) {
  const on = new Map<number, number[]>()
  for (const [bone, matrix] of bind.entries()) {
    const [x, y] = [matrix[12], matrix[13]]
    const face = faces.find((corners) => {
      const turns = corners.map((vertex, index) => {
        const [a, b] = [vertices[vertex], vertices[corners[(index + 1) % 3]]].map(
          (one) => one?.position ?? [0, 0],
        )
        return (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0])
      })
      return turns.every((turn) => turn >= 0) || turns.every((turn) => turn <= 0)
    })
    if (face) on.set(islands[face[0]], [...(on.get(islands[face[0]]) ?? []), bone])
  }
  return on
}

/** A vertex's shares among the bones of its own piece, which place it in the reference pose. */
function poseShares(joints: number[], shares: number[], own?: number[]): number[] {
  if (!own) return shares
  const kept = shares.map((share, slot) => (own.includes(joints[slot]) ? share : 0))
  const total = kept.reduce((sum, share) => sum + share, 0)
  return total > 0 ? kept.map((share) => share / total) : shares
}

/** Whether any of a part's triangles has paint in the box around it, as the compiler looks for it. */
function isPainted({ width, height, data }: PaintedMask, uvs: number[], indices: number[]) {
  for (let index = 0; index < indices.length; index += 3) {
    const corners = [0, 1, 2].map((corner) => indices[index + corner] * 2)
    const [left, right] = [Math.min, Math.max].map((end) =>
      Math.floor(end(...corners.map((at) => uvs[at])) * width),
    )
    const [top, bottom] = [Math.min, Math.max].map((end) =>
      Math.floor(end(...corners.map((at) => uvs[at + 1])) * height),
    )
    for (let y = Math.max(0, top); y <= Math.min(height - 1, bottom); y++) {
      for (let x = Math.max(0, left); x <= Math.min(width - 1, right); x++) {
        if (data[y * width + x] > 5) return true
      }
    }
  }
  return false
}

/**
 * Drawings other than the default lie folded up in one point. Each has a shape that unfolds it and
 * folds the default up, so a clip shows it by blending to that shape.
 */
function hideOthers(
  mesh: Mesh,
  swaps: { group: number; id: number; shown: boolean; vertices: number[] }[],
) {
  for (const group of new Set(swaps.map((swap) => swap.group))) {
    const own = swaps.filter((swap) => swap.group === group)
    const open = (vertices: number[]) =>
      vertices.map((vertex) => mesh.unposed.slice(vertex * 3, vertex * 3 + 3))
    const shown = own.filter((swap) => swap.shown).flatMap(({ vertices }) => vertices)
    const shownAt = open(shown)
    for (const id of new Set(own.filter((swap) => !swap.shown).map((swap) => swap.id))) {
      const vertices = own.filter((swap) => swap.id === id).flatMap((swap) => swap.vertices)
      const at = open(vertices)
      const moves = new Map<number, readonly [number, number, number, number]>()
      const fold = (from: number, to: number) =>
        [0, 1, 2].map((axis) => mesh.positions[to * 3 + axis] - mesh.positions[from * 3 + axis])
      const [middle, shownMiddle] = [vertices[0], shown[0]]
      if (middle === undefined || at.length === 0) continue
      for (const vertex of vertices) {
        const [x, y, z] = fold(vertex, middle)
        moves.set(vertex, [-x, -y, -z, 1])
      }
      for (const vertex of shownAt.length > 0 ? shown : []) {
        const [x, y, z] = fold(vertex, shownMiddle)
        moves.set(vertex, [x, y, z, 1])
      }
      mesh.appearances.push({
        group,
        appearance: id,
        // Apart from the source's own shapes, whose ids are small numbers
        morph: {
          id: 0x40000000 + mesh.appearances.length,
          name: `Appearance ${id}`,
          vertices: moves,
        },
      })
      for (const vertex of vertices) {
        const to = middle * 3
        if (vertex === middle) continue
        for (const axis of [0, 1, 2]) {
          mesh.positions[vertex * 3 + axis] = mesh.positions[to + axis]
        }
      }
    }
  }
}

// ── Bones ──────────────────────────────────────────────────────────────────

/** The bones another is tied to. Older files keep them with the rest of the bone's settings. */
export function ruleTargets({ blendrules, constraints }: PuppetBone) {
  return (blendrules ?? constraints?.blendrules ?? []).map((rule) =>
    typeof rule === 'string'
      ? { target: Number(rule), placeOnly: false }
      : { target: Number(rule.target), placeOnly: rule.mode === 'origin' },
  )
}

/** A bone's settings as the compiled model holds them, with where the bone ends worked out. */
function physicsOf(
  constraints: PuppetConstraints | undefined,
  index: number,
  { bones }: PuppetBody,
  { world, parents }: RestSkeleton,
): string {
  if (!constraints) return ''
  // What the editor keeps for itself, and ties, which the skeleton holds
  const left = new Set(['layout', 'preset', 'presetresponsiveness', 'blendrules'])
  const kept: PuppetConstraints = Object.fromEntries(
    Object.entries(constraints).filter(([key]) => !left.has(key)),
  )
  if (Object.keys(kept).length === 0) return ''
  const toBone = invert(world[index])
  const children = bones.flatMap((_, child) =>
    parents[child] === index ? [transform(toBone, world[child].slice(12, 15))] : [],
  )
  const reach = Math.max(0, ...children.map(([x, y]) => Math.hypot(x, y)))
  const length = Number(kept.s) || reach || 100
  // Towards its one child, else along X, turned by `a`
  const along = children.length === 1 && reach > 0 ? Math.atan2(children[0][1], children[0][0]) : 0
  const [x = 1, y = 0] = typeof kept.a === 'string' ? kept.a.split(' ').map(Number) : []
  const angle = along + (Math.atan2(y, x) || 0)
  return JSON.stringify({
    ...kept,
    ...(kept.ikce && jointLimits(kept, index, { bones }, { world, parents })),
    tp:
      kept.tp ??
      `${(Math.cos(angle) * length).toFixed(5)} ${(Math.sin(angle) * length).toFixed(5)} 0`,
  })
}

/**
 * How far a joint turns from the bone before it, to the side it bends to at rest. The source counts
 * the angle between the two bones instead, from folded up to straight (FUN_1400afd10).
 */
function jointLimits(
  { ikrmin = 0, ikrmax = Math.PI }: PuppetConstraints,
  joint: number,
  { bones }: Pick<PuppetBody, 'bones'>,
  { world, parents }: Pick<RestSkeleton, 'world' | 'parents'>,
) {
  const child = bones.findLastIndex((_, index) => parents[index] === joint)
  if (child < 0 || parents[joint] < 0) return {}
  const [before, at, after] = [parents[joint], joint, child].map((bone) =>
    world[bone].slice(12, 14),
  )
  const left = (at[0] - before[0]) * (after[1] - at[1]) - (at[1] - before[1]) * (after[0] - at[0])
  return left >= 0
    ? { ikrminl: Math.PI - ikrmax, ikrmaxl: Math.PI - ikrmin }
    : { ikrminl: ikrmin - Math.PI, ikrmaxl: ikrmax - Math.PI }
}

/** Chains end at the bones that say `ik` and start `ikd` bones above them. */
function chainsOf({ bones }: PuppetBody, { parents, local }: RestSkeleton): ModelChain[] {
  return bones.flatMap(({ constraints }, end): ModelChain[] => {
    if (!constraints?.ik) return []
    const joints = [end]
    for (let bone = parents[end]; bone >= 0 && joints.length <= (constraints.ikd ?? 2);) {
      joints.unshift(bone)
      bone = parents[bone]
    }
    if (joints.length < 2) return []
    return [
      {
        joints,
        length: joints
          .slice(1)
          .reduce((sum, joint) => sum + Math.hypot(...local[joint].slice(12, 15)), 0),
        rope: constraints.ikm === 'rope',
        stretch: constraints.ikse !== false,
      },
    ]
  })
}

/** Where a chain's orientation controller goes unless the source places it: out from its bend. */
export function bendPoint(joints: readonly number[], world: readonly Matrix[]): number[] {
  const at = (joint: number) => world[joint].slice(12, 15)
  const [start, end] = [at(joints[0]), at(joints[joints.length - 1])]
  const [x, y] = [end[0] - start[0], end[1] - start[1]]
  const length = Math.hypot(x, y) || 1
  const bend = at(joints[Math.floor(joints.length / 2)])
  const side = Math.sign((bend[1] - start[1]) * x - (bend[0] - start[0]) * y) || 1
  return [bend[0] - (y / length) * side * length, bend[1] + (x / length) * side * length, bend[2]]
}

function controllersOf(
  { bones, controllers = [] }: PuppetBody,
  { world }: RestSkeleton,
  chains: ModelChain[],
): ModelController[] {
  return chains.flatMap(({ joints, rope }) => {
    const bone = joints[joints.length - 1]
    const kinds = rope || bones[bone].constraints?.ikg === false ? [0] : [0, 1]
    return kinds.map((kind) => {
      const own = controllers.find(
        ({ id, type }) => id === boneId(bones[bone], bone) && type === kind,
      )
      // A target starts where the bone that reaches for it is
      const matrix =
        kind === 0
          ? world[bone]
          : own
            ? placed(own.origin, [...own.angles])
            : placed(bendPoint(joints, world))
      return { bone, kind, matrix }
    })
  })
}

// ── Shapes and clips ───────────────────────────────────────────────────────

/** The blend shapes something blends to: an expression, or a script. */
function blendShapes(
  { blendshapes = [], expressions = [], vertices }: PuppetBody,
  mesh: Mesh,
  rest: RestSkeleton,
): ModelMorph[] {
  const used = new Set(
    expressions.flatMap((expression) =>
      expression.blendshapematrix.flatMap(({ blendshapes: own }) => Object.keys(own).map(Number)),
    ),
  )
  const known = new Set(vertices.map(({ id }, index) => id ?? index))
  return blendshapes
    .filter(({ id, scriptaccess }) => scriptaccess || used.has(id))
    .flatMap(({ id, name, vertices: moved, settings }): ModelMorph[] => {
      const offsets = new Map<number, readonly [number, number, number, number]>()
      for (const { id: vertex, offset, alpha = 1 } of moved) {
        if (!known.has(vertex)) continue
        if (Math.hypot(...offset) < 0.001 && alpha > 0.99) continue
        const [x, y, z] = offset
        for (const at of mesh.byId.get(vertex) ?? []) offsets.set(at, [x, y, z, alpha])
      }
      if (offsets.size === 0) return []
      const near = nearBone(settings, rest)
      return [{ id, name: name || `Shape ${id}`, vertices: offsets, ...(near && { near }) }]
    })
}

function nearBone(settings: unknown, { place }: RestSkeleton): ModelMorph['near'] {
  if (typeof settings !== 'object' || !settings) return undefined
  const field = (name: string) => Reflect.get(settings, name)
  const named = field('modifierbone')
  const bone = named === '' || named === undefined ? undefined : place.get(Number(named))
  if (bone === undefined) return undefined
  return {
    bone,
    axis: typeof field('modifiermode') === 'string' && field('modifiermode') !== 'point',
    start: Number(field('modifierstartdistance') ?? 200),
    end: Number(field('modifierenddistance') ?? 150),
  }
}

/** How much of each blend shape an expression has at `value`, between the sets on either side. */
export function expressionWeights(
  { blendshapematrix, modifydefault }: PuppetExpression,
  value: number,
): Map<number, number> {
  const weights = new Map<number, number>()
  const [from, share] = [Math.floor(value), value - Math.floor(value)]
  for (const { x = 0, y = 0, blendshapes } of blendshapematrix) {
    if (x === 0 && y === 0 && !modifydefault) continue
    const near = x === from ? 1 - share : x === from + 1 ? share : 0
    for (const [id, full] of Object.entries(blendshapes)) {
      const weight = near * Math.min(1, Math.max(0, Number(full) || 0))
      weights.set(Number(id), Math.max(weights.get(Number(id)) ?? 0, weight))
    }
  }
  return weights
}

/** The appearance a group shows at `frame`: the last one picked, else its default. */
export function appearanceAt(
  { appearanceselections = [] }: Pick<PuppetAnimation, 'appearanceselections'>,
  group: { id: number; default: number },
  frame: number,
): number {
  const picked = appearanceselections
    .find((selection) => selection.group === group.id)
    ?.keys?.filter((key) => key.frame <= frame)
    .toSorted((a, b) => b.frame - a.frame)[0]
  return picked?.appearance ?? group.default
}

/** Reads an animation's channels, a number for each of its frames. */
export function sampler({ length, mode, wraploop, smoothing, stiffness, fps }: PuppetAnimation) {
  const loops = mode === 'loop' && wraploop === true
  const amount = typeof smoothing === 'number' ? smoothing : 0
  const hold = typeof stiffness === 'number' ? stiffness : 1
  const cache = new Map<unknown, ArrayLike<number>>()
  return (
    channel: unknown,
    axis: 0 | 1 | 2,
    still: number,
    // Only what places a bone is softened
    soft = true,
  ): ArrayLike<number> | null => {
    const keys = axisKeys(channel, axis)
    if (keys.length === 0) return null
    const known = cache.get(keys)
    if (known) return known
    const looped = loops ? loopKeys(keys, length) : keys
    const samples = Array.from({ length: length + 1 }, (_, frame) =>
      sampleKeys(looped, frame, still),
    )
    const smooth = smoothSamples(
      samples,
      !soft ? { fps, amount: 0, stiffness: 1, loops } : { fps, amount, stiffness: hold, loops },
    )
    cache.set(keys, smooth)
    return smooth
  }
}

function compileClip(
  animation: PuppetAnimation,
  puppet: PuppetBody,
  rest: RestSkeleton,
  {
    rules,
    controllers,
    morphs,
    mesh,
  }: { rules: ModelRule[]; controllers: ModelController[]; morphs: ModelMorph[]; mesh: Mesh },
): ModelClip {
  const { id, name, mode, fps, length, bones = [], events = [] } = animation
  const frames = Array.from({ length: length + 1 }, (_, frame) => frame)
  const sample = sampler(animation)
  const one = (channel: unknown, still: number) => {
    const samples = sample(channel, 0, still, false)
    return frames.map((frame) => samples?.[frame] ?? still)
  }
  const own = puppet.bones.map((bone, index) =>
    bones.find((moved, order) => (moved.id ?? order) === boneId(bone, index)),
  )
  const track = (
    base: { origin: ArrayLike<number>; angles: ArrayLike<number> },
    still: { origin: ArrayLike<number>; angles: ArrayLike<number> },
    moved?: { origin?: unknown; angles?: unknown; scale?: unknown },
  ) => {
    const axes = ([0, 1, 2] as const).map((axis) => ({
      origin: sample(moved?.origin, axis, still.origin[axis]),
      angles: sample(moved?.angles, axis, still.angles[axis]),
      scale: sample(moved?.scale, axis, 1),
    }))
    return frames.flatMap((frame) => [
      ...axes.map(({ origin }, at) => base.origin[at] + (origin?.[frame] ?? still.origin[at])),
      ...axes.map(({ angles }, at) => base.angles[at] + (angles?.[frame] ?? still.angles[at])),
      ...axes.map(({ scale }) => scale?.[frame] ?? 1),
    ])
  }
  const tracks = puppet.bones.map(({ angles }, index) => {
    const above = puppet.bones[rest.parents[index]]?.angles
    return track(
      {
        origin: rest.bindLocal[index].slice(12, 15),
        angles: angles.map((angle, axis) => angle - (above?.[axis] ?? 0)),
      },
      rest.pose[index],
      own[index],
    )
  })

  // A bone fades with those above it, and is moved to the front with them
  const alphas: number[][] = []
  const priorities: number[][] = []
  for (const [index, moved] of own.entries()) {
    const above = rest.parents[index]
    alphas.push(
      one(moved?.alpha, rest.pose[index].alpha).map(
        (alpha, frame) => Math.min(1, Math.max(0, alpha)) * (alphas[above]?.[frame] ?? 1),
      ),
    )
    priorities.push(
      one(moved?.priorityoffset, 0).map(
        (offset, frame) => offset + (priorities[above]?.[frame] ?? 0),
      ),
    )
  }

  const weights = morphs.map(() => frames.map(() => 0))
  for (const { id: channel, animation: keys } of animation.expressionchannels ?? []) {
    const expression = puppet.expressions?.find((candidate) => candidate.id === channel)
    if (!expression) continue
    one(keys, 0).forEach((value, frame) => {
      for (const [shape, weight] of expressionWeights(expression, value)) {
        const at = morphs.findIndex((morph) => morph.id === shape)
        if (at >= 0) weights[at][frame] = Math.max(weights[at][frame], weight)
      }
    })
  }
  for (const { group, appearance, morph } of mesh.appearances) {
    const source = puppet.appearancegroups?.find((candidate) => candidate.id === group)
    if (!source) continue
    const at = morphs.indexOf(morph)
    for (const frame of frames) {
      weights[at][frame] = appearanceAt(animation, source, frame) === appearance ? 1 : 0
    }
  }
  const moving = weights.flatMap((samples, morph) =>
    samples.some((weight) => weight > 0.001) ? [{ morph, weights: samples }] : [],
  )

  return {
    id,
    name,
    mode,
    fps,
    frames: length,
    tracks,
    ...(own.some((moved) => moved?.enabled === false) && {
      disabled: own.map((moved) => moved?.enabled === false),
    }),
    ...(controllers.length > 0 && {
      controllers: controllers.map(({ bone, kind, matrix }) => {
        const moved = animation.controllers?.find(
          (controller) =>
            controller.id === boneId(puppet.bones[bone], bone) && controller.type === kind,
        )
        const angles = kind === 0 ? puppet.bones[bone].angles : [0, 0, 0]
        return track(
          { origin: Array.from(matrix).slice(12, 15), angles },
          { origin: [0, 0, 0], angles: [0, 0, 0] },
          moved,
        )
      }),
    }),
    ...(rules.length > 0 && {
      rules: rules.map(({ bone, target }) =>
        one(
          animation.blendrules?.find(
            (rule) =>
              rule.id === boneId(puppet.bones[bone], bone) &&
              rule.target === boneId(puppet.bones[target], target),
          )?.animation,
          0,
        ),
      ),
    }),
    ...(alphas.some((samples) => samples.some((alpha) => alpha < 0.99)) && { alphas }),
    ...(priorities.some((samples) => samples.some((offset) => offset !== 0)) && { priorities }),
    ...(moving.length > 0 && { morphs: moving }),
    ...(events.length > 0 && {
      events: events.flatMap((event) =>
        event.name && event.frame !== undefined
          ? [{ seconds: event.frame / fps, payload: JSON.stringify(event) }]
          : [],
      ),
    }),
  }
}
