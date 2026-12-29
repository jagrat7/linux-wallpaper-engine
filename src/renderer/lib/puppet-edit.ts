import type {
  PuppetAnimation,
  PuppetAnimationBone,
  PuppetBody,
  PuppetBone,
  PuppetConstraints,
  PuppetKey,
  PuppetSource,
} from '@wallpaperx/contracts/puppet'
import { bendPoint, ruleTargets } from '@wallpaperx/puppet/compile'
import { axisKeys, loopKeys, sampleKeys } from '@wallpaperx/puppet/keys'
import { invert, multiply, type Matrix } from '@wallpaperx/puppet/matrix'
import { boneId, restSkeleton } from '@wallpaperx/puppet/skeleton'

// Edits to a puppet's source. Each takes the source and returns a changed one.

export type Point = readonly [number, number]
export type PuppetEdit = (source: PuppetSource) => PuppetSource

export const editBody =
  (edit: (body: PuppetBody) => PuppetBody): PuppetEdit =>
  (source) => ({ ...source, puppet: edit(source.puppet) })

/** The next free id in a list whose members may leave theirs out. */
export const nextId = (list: readonly { id?: number }[] = []) =>
  Math.max(0, ...list.map(({ id }, index) => id ?? index)) + 1

/** Replaces the one in a list with this id. */
const change = <T extends { id?: number }>(
  list: readonly T[] = [],
  id: number,
  edit: (one: T) => T | null,
): T[] =>
  list.flatMap((one, index) => {
    if ((one.id ?? index) !== id) return [one]
    const next = edit(one)
    return next ? [next] : []
  })

// ── Bones ──────────────────────────────────────────────────────────────────

/** Every bone's settings with nothing set, as Wallpaper Engine's editor starts them. */
export const CONSTRAINTS: PuppetConstraints = {
  se: false,
  rs: 200,
  rf: 20,
  ri: 30,
  ts: 200,
  tf: 20,
  ti: 30,
  re: false,
  ge: false,
  gd: '0 -1 0',
  m: 20,
  s: 0,
  a: '1 0 0',
  r: true,
  rax: false,
  ray: false,
  raz: true,
  t: false,
  tax: true,
  tay: true,
  taz: true,
  tm: 100,
  la: false,
  lamin: '0 0 -3.14159265358',
  lamax: '0 0 3.14159265358',
  lt: false,
  ltmax: 100,
  ik: false,
  ikd: 2,
  ikg: true,
  ikr: true,
  ikrd: 25,
  ikce: false,
  ikrmin: 0,
  ikrmax: Math.PI,
  ikcp: false,
  ikcpn: 1,
  ikm: '',
  ikse: true,
  ikfe: false,
}
const RIGHT_ANGLE = Math.PI / 2
/** What a bone does by itself: the presets of Wallpaper Engine's bone settings. */
export const BONE_PRESETS: { value: string; label: string; settings: PuppetConstraints }[] = [
  { value: 'none', label: 'Nothing', settings: {} },
  { value: 'bouncyrotation', label: 'Springs, turning', settings: { se: true, rs: 300, la: true } },
  {
    value: 'bouncyposition',
    label: 'Springs, sliding',
    settings: { se: true, r: false, t: true, ts: 300 },
  },
  {
    value: 'gravityrotation',
    label: 'Hangs, turning',
    settings: {
      re: true,
      ge: true,
      la: true,
      lamin: `0 0 ${-RIGHT_ANGLE}`,
      lamax: `0 0 ${RIGHT_ANGLE}`,
    },
  },
  {
    value: 'gravityposition',
    label: 'Hangs, sliding',
    settings: { re: true, r: false, t: true, ge: true },
  },
  { value: 'dragrotation', label: 'Drags, turning', settings: { re: true } },
  { value: 'dragposition', label: 'Drags, sliding', settings: { re: true, r: false, t: true } },
  { value: 'ik2limbs', label: 'Reaches, as an arm or leg', settings: { ik: true, ikd: 2 } },
  { value: 'ikconstrained', label: 'Bends only so far', settings: { ikce: true } },
  {
    value: 'ikrope4',
    label: 'Ends a rope',
    settings: { ik: true, ikm: 'rope', ikd: 4, ge: true, m: 600, tf: 5, ikg: false, ikr: false },
  },
]
export const presetOf = ({ constraints }: PuppetBone) => {
  if (!constraints) return 'none'
  if (constraints.ikce) return 'ikconstrained'
  if (constraints.ik) return constraints.ikm === 'rope' ? 'ikrope4' : 'ik2limbs'
  const kind = constraints.se
    ? 'bouncy'
    : constraints.re
      ? constraints.ge
        ? 'gravity'
        : 'drag'
      : ''
  return kind ? kind + (constraints.t && !constraints.r ? 'position' : 'rotation') : 'none'
}

export const setConstraints = (id: number, constraints: PuppetConstraints) =>
  editBody((body) =>
    withChains({
      ...body,
      bones: change(body.bones, id, (bone) => ({
        ...bone,
        constraints: { ...CONSTRAINTS, ...bone.constraints, ...constraints },
      })),
    }),
  )
/** Makes a bone move by itself in one of the ways above, keeping what ties it to others. */
export const setPreset = (id: number, value: string): PuppetEdit => {
  const { settings = {} } = BONE_PRESETS.find((preset) => preset.value === value) ?? {}
  return setConstraints(id, { ...CONSTRAINTS, ...settings, preset: value })
}

/** The lists Wallpaper Engine keeps of a puppet's chains, which follow from its bones' settings. */
function withChains(body: PuppetBody): PuppetBody {
  const rest = restSkeleton(body)
  const ends = body.bones.flatMap(({ constraints }, index) =>
    constraints?.ik && rest.parents[index] >= 0 ? [{ index, constraints }] : [],
  )
  const chains = ends.map(({ index, constraints }) => {
    const joints = [index]
    for (let bone = rest.parents[index]; bone >= 0 && joints.length <= (constraints.ikd ?? 2);) {
      joints.unshift(bone)
      bone = rest.parents[bone]
    }
    return { index, joints, constraints }
  })
  const controllers = chains.flatMap(({ index, joints, constraints }) => {
    const id = boneId(body.bones[index], index)
    const known = (type: number) =>
      body.controllers?.find((controller) => controller.id === id && controller.type === type)
    const { origin, angles } = body.bones[index]
    const poles =
      constraints.ikm === 'rope' || constraints.ikg === false
        ? []
        : [
            known(1) ?? {
              id,
              type: 1,
              origin: bendPoint(joints, rest.world).map((part) => Math.round(part)),
              angles: [0, 0, 0],
            },
          ]
    return [{ ...known(0), id, type: 0, origin, angles }, ...poles]
  })
  const bases = [...new Set(chains.map(({ joints }) => joints[0]))]
  return {
    ...body,
    controllers,
    iksets: bases.map((bone) => ({
      bone,
      subbases: [
        ...Map.groupBy(
          chains.filter(({ joints }) => joints[0] === bone),
          ({ joints }) => joints[1],
        ),
      ].map(([sub, own]) => ({
        bone: sub,
        chains: own.map(({ index, joints }) => ({ endbone: index, joints })),
      })),
    })),
  }
}

/** Places a bone, on another one if any. */
export const addBone = (origin: Point, parent: number, name?: string) =>
  editBody((body) => {
    const id = nextId(body.bones)
    const at = body.bones.findIndex((bone, index) => boneId(bone, index) === parent)
    return withChains({
      ...body,
      bones: [
        ...body.bones,
        {
          id,
          name: name ?? `Bone ${id}`,
          origin: [Math.round(origin[0]), Math.round(origin[1]), 0],
          angles: [0, 0, 0],
          parent: at,
        },
      ],
    })
  })

export const changeBone = (id: number, edit: Partial<PuppetBone>) =>
  editBody((body) =>
    withChains({ ...body, bones: change(body.bones, id, (bone) => ({ ...bone, ...edit })) }),
  )

/** Removes a bone. What hung on it, and what it held, goes to the bone it hung on. */
export const removeBone =
  (id: number): PuppetEdit =>
  (source) => {
    const { bones, vertices } = source.puppet
    const index = bones.findIndex((bone, at) => boneId(bone, at) === id)
    if (index < 0 || bones.length < 2) return source
    const parent = bones[index].parent ?? -1
    const kept = bones.filter((_, at) => at !== index)
    // The place in the list of a bone by its place before
    const place = (at: number) => (at > index ? at - 1 : at)
    const heir = boneId(parent < 0 ? kept[0] : bones[parent], Math.max(0, parent))
    const others = <T extends { id?: number }>(list: readonly T[] = []) =>
      list.filter((one) => one.id !== id)
    return {
      ...source,
      puppet: withChains({
        ...source.puppet,
        bones: kept.map(({ parent: above = -1, ...bone }) => ({
          ...bone,
          parent: above === index ? place(parent) : place(above),
          ...(bone.blendrules && {
            blendrules: bone.blendrules.filter(
              (rule) => Number(typeof rule === 'string' ? rule : rule.target) !== id,
            ),
          }),
        })),
        vertices: vertices.map((vertex) =>
          vertex.indices?.includes(id)
            ? {
                ...vertex,
                ...joinWeights(
                  vertex.indices.map((one) => (one === id ? heir : one)),
                  vertex.weights,
                ),
              }
            : vertex,
        ),
        referencepose: others(source.puppet.referencepose),
        controllers: others(source.puppet.controllers),
        attachments: source.puppet.attachments?.filter((point) => point.parent !== id),
      }),
      animations: source.animations?.map((animation) => ({
        ...animation,
        bones: others(animation.bones),
        controllers: others(animation.controllers),
        blendrules: animation.blendrules?.filter((rule) => rule.id !== id && rule.target !== id),
      })),
    }
  }

/** Whether a bone can hang on another: bones come after what they hang on. */
export const canHang = ({ bones }: PuppetBody, index: number, parent: number) =>
  parent < index && parent !== index && index < bones.length

export const setTies = (id: number, targets: readonly { target: number; mode: string }[]) =>
  changeBone(id, {
    blendrules: targets.map(({ target, mode }) => ({ target: String(target), mode })),
  })
export const tiesOf = (bone: PuppetBone) =>
  ruleTargets(bone).map(({ target, placeOnly }) => ({
    target,
    mode: placeOnly ? 'origin' : 'transform',
  }))

// ── Weights ────────────────────────────────────────────────────────────────

/** Four bones and their shares, with one bone twice added up and the rest filled in. */
function joinWeights(indices: readonly number[], weights: readonly number[] = [1, 0, 0, 0]) {
  const held = new Map<number, number>()
  indices.forEach((id, slot) => held.set(id, (held.get(id) ?? 0) + (weights[slot] ?? 0)))
  const most = [...held].toSorted((a, b) => b[1] - a[1]).slice(0, 4)
  const total = most.reduce((sum, [, weight]) => sum + weight, 0) || 1
  return {
    indices: [0, 1, 2, 3].map((slot) => most[slot]?.[0] ?? most[0][0]),
    weights: [0, 1, 2, 3].map((slot) => (most[slot]?.[1] ?? 0) / total),
  }
}

export interface WeightBrush {
  mode: 'add' | 'subtract' | 'smooth'
  /** Across, in picture pixels. */
  size: number
  strength: number
}

/** One dab of a brush: gives the points under it to a bone, takes them away, or evens them out. */
export function paintWeights(
  body: PuppetBody,
  bone: number,
  at: Point,
  { mode, size, strength }: WeightBrush,
  /** Paints only on this piece of the mesh. */
  island?: number,
): PuppetBody {
  const radius = size / 2
  const near = body.vertices.map((vertex) => {
    if (island !== undefined && vertex.vertexisland !== island) return 0
    const away = Math.hypot(vertex.position[0] - at[0], vertex.position[1] - at[1]) / radius
    return away < 1 ? (1 - away * away) * strength : 0
  })
  const mean = new Map<number, number>()
  if (mode === 'smooth') {
    const total = near.reduce((sum, share) => sum + share, 0) || 1
    body.vertices.forEach(({ indices = [], weights = [] }, index) => {
      if (near[index] === 0) return
      indices.forEach((id, slot) =>
        mean.set(id, (mean.get(id) ?? 0) + (weights[slot] * near[index]) / total),
      )
    })
  }
  return {
    ...body,
    vertices: body.vertices.map((vertex, index) => {
      const share = near[index]
      if (share === 0) return vertex
      const { indices = [0, 0, 0, 0], weights = [1, 0, 0, 0] } = vertex
      if (mode === 'subtract' && indices.every((id, slot) => id === bone || weights[slot] === 0)) {
        return vertex
      }
      const next =
        mode === 'smooth'
          ? {
              indices: [...indices, ...mean.keys()],
              weights: [
                ...weights.map((one) => one * (1 - share)),
                ...[...mean.values()].map((one) => one * share),
              ],
            }
          : mode === 'add'
            ? {
                indices: [...indices, bone],
                weights: [...weights.map((one) => one * (1 - share)), share],
              }
            : {
                indices,
                weights: weights.map((one, slot) =>
                  indices[slot] === bone ? one * (1 - share) : one,
                ),
              }
      return { ...vertex, ...joinWeights(next.indices, next.weights) }
    }),
  }
}

// ── Mesh ───────────────────────────────────────────────────────────────────

export const moveVertices = (picked: ReadonlySet<number>, by: Point) =>
  editBody((body) => {
    const [dx, dy] = by
    return {
      ...body,
      vertices: body.vertices.map((vertex, index) => {
        if (!picked.has(index)) return vertex
        const [x, y, z] = vertex.position
        return { ...vertex, position: [x + dx, y + dy, z] }
      }),
    }
  })

/** Moves points of the mesh together with the spot of the picture they show. */
export const slideVertices = (picked: ReadonlySet<number>, by: Point, size: Point) =>
  editBody((body) => ({
    ...moveVertices(picked, by)({ version: 'PUED0002', puppet: body }).puppet,
    vertices: body.vertices.map((vertex, index) => {
      if (!picked.has(index)) return vertex
      const [x, y, z] = vertex.position
      return {
        ...vertex,
        position: [x + by[0], y + by[1], z],
        uvs: [vertex.uvs[0] + by[0] / size[0], vertex.uvs[1] - by[1] / size[1]],
      }
    }),
  }))

/** Removes points, and the triangles they were corners of. */
export const removeVertices = (picked: ReadonlySet<number>) =>
  editBody((body) => keepFaces(body, (face) => !face.some((vertex) => picked.has(vertex))))
export const removeFaces = (picked: ReadonlySet<number>) =>
  editBody((body) => keepFaces(body, (_, index) => !picked.has(index)))

function keepFaces(
  body: PuppetBody,
  keep: (face: readonly number[], index: number) => boolean,
): PuppetBody {
  const faces = body.faces.filter(keep)
  const used = new Set(faces.flat())
  if (used.size === 0) return body
  const place = new Map([...used].toSorted((a, b) => a - b).map((vertex, index) => [vertex, index]))
  return {
    ...body,
    vertices: body.vertices.filter((_, index) => used.has(index)),
    faces: faces.map((face) => face.map((vertex) => place.get(vertex) ?? 0)),
  }
}

const cross = (a: Point, b: Point, c: Point) =>
  (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])
const flat = ({ position: [x, y] }: { position: readonly number[] }): Point => [x, y]

/** How much of each corner a point in a triangle is, or null outside it. */
export function within([a, b, c]: readonly Point[], point: Point): [number, number, number] | null {
  const whole = cross(a, b, c)
  if (Math.abs(whole) < 1e-9) return null
  const shares: [number, number, number] = [
    cross(b, c, point) / whole,
    cross(c, a, point) / whole,
    cross(a, b, point) / whole,
  ]
  return shares.every((share) => share >= -1e-6) ? shares : null
}

/** The triangle at a point, and how much of each corner is there. */
export function faceAt({ vertices, faces }: PuppetBody, point: Point) {
  for (let index = faces.length - 1; index >= 0; index--) {
    const shares = within(
      faces[index].map((vertex) => flat(vertices[vertex])),
      point,
    )
    if (shares) return { index, shares }
  }
  return null
}

/** Puts a point in the mesh, which cuts the triangle it is in into three. */
export const addVertex = (at: Point) =>
  editBody((body) => {
    const found = faceAt(body, at)
    if (!found) return body
    const corners = body.faces[found.index]
    const mix = (part: (vertex: PuppetBody['vertices'][number]) => readonly number[]) =>
      part(body.vertices[corners[0]]).map((_, axis) =>
        corners.reduce(
          (sum, vertex, corner) => sum + part(body.vertices[vertex])[axis] * found.shares[corner],
          0,
        ),
      )
    const joined = joinWeights(
      corners.flatMap((vertex) => body.vertices[vertex].indices ?? [0, 0, 0, 0]),
      corners.flatMap((vertex, corner) =>
        (body.vertices[vertex].weights ?? [1, 0, 0, 0]).map((one) => one * found.shares[corner]),
      ),
    )
    const added = body.vertices.length
    return {
      ...body,
      vertices: [
        ...body.vertices,
        {
          ...body.vertices[corners[0]],
          id: nextId(body.vertices),
          position: mix(({ position }) => position),
          offset: mix(({ offset = [0, 0, 0] }) => offset),
          uvs: mix(({ uvs }) => uvs),
          ...joined,
        },
      ],
      faces: body.faces.flatMap((face, index) =>
        index === found.index
          ? [0, 1, 2].map((corner) => [face[corner], face[(corner + 1) % 3], added])
          : [face],
      ),
    }
  })

/** Joins three points with a triangle, unless they already have one. */
export const joinVertices = (picked: ReadonlySet<number>) =>
  editBody((body) => {
    const corners = [...picked]
    if (corners.length !== 3) return body
    if (body.faces.some((face) => corners.every((vertex) => face.includes(vertex)))) return body
    const [a, b, c] = corners.map((vertex) => flat(body.vertices[vertex]))
    return {
      ...body,
      faces: [...body.faces, cross(a, b, c) > 0 ? corners : corners.toReversed()],
    }
  })

/** Cuts the picked points' triangles off the rest, as a piece that moves on its own. */
export const cutVertices = (picked: ReadonlySet<number>) =>
  editBody((body) => {
    const inside = (face: readonly number[]) => face.every((vertex) => picked.has(vertex))
    const cut = body.faces.filter(inside)
    if (cut.length === 0 || cut.length === body.faces.length) return body
    const known = body.vertexislands ?? []
    const island =
      Math.max(
        0,
        ...known.map(({ id }) => id),
        ...body.vertices.map((one) => one.vertexisland ?? 0),
      ) + 1
    const shared = new Set(body.faces.filter((face) => !inside(face)).flat())
    const vertices = [...body.vertices]
    const place = new Map<number, number>()
    for (const vertex of new Set(cut.flat())) {
      if (shared.has(vertex)) {
        place.set(vertex, vertices.length)
        vertices.push({ ...vertices[vertex], id: nextId(vertices), vertexisland: island })
      } else {
        vertices[vertex] = { ...vertices[vertex], vertexisland: island }
      }
    }
    return {
      ...body,
      vertices,
      faces: body.faces.map((face) =>
        inside(face) ? face.map((vertex) => place.get(vertex) ?? vertex) : face,
      ),
      vertexislands: [...known, { id: island }],
    }
  })

// ── Shapes, masks, appearances and attachments ─────────────────────────────

export const addShape = (name: string) =>
  editBody((body) => {
    const id = nextId(body.blendshapes)
    // Each gets a slider of its own to animate, which others can be mixed into
    return {
      ...body,
      blendshapes: [...(body.blendshapes ?? []), { id, name, vertices: [] }],
      expressions: [
        ...(body.expressions ?? []),
        {
          id: nextId(body.expressions),
          name,
          blendshapematrix: [{ x: 1, y: 0, blendshapes: { [id]: 1 } }],
        },
      ],
    }
  })

export const removeShape =
  (id: number): PuppetEdit =>
  (source) => {
    const expressions = (source.puppet.expressions ?? []).flatMap((expression) => {
      const blendshapematrix = expression.blendshapematrix.map(({ blendshapes, ...set }) => ({
        ...set,
        blendshapes: Object.fromEntries(
          Object.entries(blendshapes).filter(([shape]) => Number(shape) !== id),
        ),
      }))
      return blendshapematrix.some(({ blendshapes }) => Object.keys(blendshapes).length > 0)
        ? [{ ...expression, blendshapematrix }]
        : []
    })
    const kept = new Set(expressions.map((expression) => expression.id))
    return {
      ...source,
      puppet: {
        ...source.puppet,
        blendshapes: change(source.puppet.blendshapes, id, () => null),
        expressions,
      },
      animations: source.animations?.map((animation) => ({
        ...animation,
        expressionchannels: animation.expressionchannels?.filter((channel) => kept.has(channel.id)),
      })),
    }
  }

export const renameShape = (id: number, name: string) =>
  editBody((body) => ({
    ...body,
    blendshapes: change(body.blendshapes, id, (shape) => ({ ...shape, name })),
    expressions: body.expressions?.map((expression) =>
      expression.name === body.blendshapes?.find((shape) => shape.id === id)?.name
        ? { ...expression, name }
        : expression,
    ),
  }))

/** Moves points in one shape only, and says how opaque they are in it. */
export const shapeVertices = (id: number, picked: ReadonlySet<number>, by: Point, alpha?: number) =>
  editBody((body) => ({
    ...body,
    blendshapes: change(body.blendshapes, id, (shape) => {
      const moved = new Map(shape.vertices.map((vertex) => [vertex.id, vertex]))
      for (const index of picked) {
        const vertex = body.vertices[index].id ?? index
        const { offset = [0, 0, 0], ...known } = moved.get(vertex) ?? { alpha: 1 }
        moved.set(vertex, {
          ...known,
          id: vertex,
          offset: [offset[0] + by[0], offset[1] + by[1], offset[2]],
          ...(alpha !== undefined && { alpha }),
        })
      }
      return { ...shape, vertices: [...moved.values()] }
    }),
  }))

/** How much of each shape one slider has, by its places from 1 up. */
export const setExpression = (id: number, sets: readonly Record<string, number>[]) =>
  editBody((body) => ({
    ...body,
    expressions: change(body.expressions, id, (expression) => ({
      ...expression,
      blendshapematrix: sets.map((blendshapes, index) => ({ x: index + 1, y: 0, blendshapes })),
    })),
  }))

export const setMask = (
  island: number,
  mask: {
    texture?: string
    invert?: boolean
    hidemaskgeometry?: boolean
    additive?: boolean
  } | null,
) =>
  editBody((body) => {
    const islands = body.vertexislands ?? []
    const known = islands.find(({ id }) => id === island) ?? { id: island }
    const others = islands.filter(({ id }) => id !== island)
    const { clippingmaskid, clippingmaskblendmode, ...plain } = known
    const masks = body.clippingmasks ?? []
    if (!mask) {
      return {
        ...body,
        clippingmasks: masks.filter(
          ({ id }) => id !== clippingmaskid || others.some((other) => other.clippingmaskid === id),
        ),
        vertexislands: [...others, plain],
      }
    }
    const id = clippingmaskid ?? nextId(masks)
    const { additive = clippingmaskblendmode === 'additive', ...edit } = mask
    const before = masks.find((one) => one.id === id) ?? { id, name: `Mask ${id}`, texture: '' }
    return {
      ...body,
      clippingmasks: [...masks.filter((one) => one.id !== id), { ...before, ...edit }],
      vertexislands: [
        ...others,
        { ...plain, clippingmaskid: id, ...(additive && { clippingmaskblendmode: 'additive' }) },
      ],
    }
  })

export const islandName = ({ vertexislands = [] }: PuppetBody, id: number, index: number) =>
  vertexislands.find((island) => island.id === id)?.name ?? `Part ${index + 1}`
/** The pieces of the mesh, in the order they were made. */
export const islands = ({ vertices }: PuppetBody) => [
  ...new Set(vertices.map(({ vertexisland = 0 }) => vertexisland)),
]

const middleOf = ({ vertices }: PuppetBody, island: number): Point => {
  const own = vertices.filter((vertex) => vertex.vertexisland === island)
  const middle = (axis: 0 | 1) => {
    const places = own.map(({ position }) => position[axis])
    return (Math.min(...places) + Math.max(...places)) / 2
  }
  return [middle(0), middle(1)]
}

/** Makes a piece of the mesh the one others can take the place of. */
export const addAppearances = (island: number, name: string) =>
  editBody((body) => ({
    ...body,
    appearancegroups: [
      ...(body.appearancegroups ?? []),
      {
        id: nextId(body.appearancegroups),
        name,
        reference: 1,
        default: 1,
        type: 'mesh' as const,
        vertexislands: [],
        sourceislands: [],
        appearances: [{ id: 1, name: 'Normal', offset: [0, 0], vertexislands: [island] }],
      },
    ],
  }))

/** Adds a piece as another drawing of a group, over the middle of the first one. */
export const addAppearance = (group: number, island: number) =>
  editBody((body) => ({
    ...body,
    appearancegroups: change(body.appearancegroups, group, (one) => {
      const reference = one.appearances.find(({ id }) => id === one.reference)?.vertexislands?.[0]
      const [x, y] = middleOf(body, island)
      const [toX, toY] = reference === undefined ? [x, y] : middleOf(body, reference)
      const id = nextId(one.appearances)
      return {
        ...one,
        appearances: [
          ...one.appearances,
          {
            id,
            name: `Drawing ${id}`,
            offset: [Math.round(x - toX), Math.round(toY - y)],
            vertexislands: [island],
          },
        ],
      }
    }),
  }))
export const changeAppearances = (
  id: number,
  edit: (
    group: NonNullable<PuppetBody['appearancegroups']>[number],
  ) => NonNullable<PuppetBody['appearancegroups']>[number] | null,
) => editBody((body) => ({ ...body, appearancegroups: change(body.appearancegroups, id, edit) }))

export const addAttachment = (bone: number, at: Point) =>
  editBody((body) => {
    const rest = restSkeleton(body)
    const index = rest.place.get(bone)
    if (index === undefined) return body
    const list = body.attachments ?? []
    const local = multiply(invert(rest.world[index]), [
      1,
      0,
      0,
      0,
      0,
      1,
      0,
      0,
      0,
      0,
      1,
      0,
      at[0],
      at[1],
      0,
      1,
    ])
    const names = new Set(list.map(({ name }) => name))
    let number = list.length + 1
    while (names.has(`Point ${number}`)) number++
    return {
      ...body,
      attachments: [...list, { name: `Point ${number}`, parent: bone, transform: local }],
    }
  })

// ── Poses and motions ──────────────────────────────────────────────────────

/** Puts a bone where it was dragged in the pose the puppet starts from. */
export const setReference = (id: number, transform: Matrix | null) =>
  editBody((body) => ({
    ...body,
    referencepose: [
      ...(body.referencepose ?? []).filter((pose) => pose.id !== id),
      ...(transform ? [{ id, transform, alpha: 1 }] : []),
    ],
  }))

export const addAnimation: PuppetEdit = (source) => ({
  ...source,
  animations: [
    ...(source.animations ?? []),
    {
      id: nextId(source.animations),
      name: `Motion ${(source.animations?.length ?? 0) + 1}`,
      mode: 'loop',
      fps: 30,
      length: 120,
      wraploop: true,
      bones: [],
    },
  ],
})
export const changeAnimation =
  (id: number, edit: (animation: PuppetAnimation) => PuppetAnimation | null): PuppetEdit =>
  (source) => ({ ...source, animations: change(source.animations, id, edit) })

/** One thing in a motion that can be keyed. */
export type Channel =
  | {
      of: 'bone' | 'target' | 'side'
      id: number
      field: 'origin' | 'angles' | 'scale'
      axis: 0 | 1 | 2
    }
  | { of: 'bone'; id: number; field: 'alpha' | 'priorityoffset'; axis: 0 }
  | { of: 'tie'; id: number; target: number }
  | { of: 'shape'; id: number }

type Keys = readonly PuppetKey[]
const isAxis = (field: string) => field === 'origin' || field === 'angles' || field === 'scale'

/** The keys of a channel. */
export function keysOf(animation: PuppetAnimation, channel: Channel): Keys {
  if (channel.of === 'shape') {
    return axisKeys(animation.expressionchannels?.find(({ id }) => id === channel.id)?.animation)
  }
  if (channel.of === 'tie') {
    return axisKeys(
      animation.blendrules?.find(({ id, target }) => id === channel.id && target === channel.target)
        ?.animation,
    )
  }
  const type = channel.of === 'side' ? 1 : 0
  const owner =
    channel.of === 'bone'
      ? animation.bones?.find(({ id }) => id === channel.id)
      : animation.controllers?.find((one) => one.id === channel.id && one.type === type)
  return owner ? axisKeys(Reflect.get(owner, channel.field), channel.axis) : []
}

/** What a channel holds where nothing is keyed. */
export const stillOf = (channel: Channel) =>
  channel.of === 'bone' && (channel.field === 'scale' || channel.field === 'alpha') ? 1 : 0

export const valueAt = (animation: PuppetAnimation, channel: Channel, frame: number) => {
  const keys = keysOf(animation, channel)
  const { mode, wraploop, length } = animation
  return sampleKeys(
    mode === 'loop' && wraploop ? loopKeys(keys, length) : keys,
    frame,
    stillOf(channel),
  )
}

/** Replaces the keys of a channel. */
export function setKeys(animation: PuppetAnimation, channel: Channel, keys: Keys): PuppetAnimation {
  const upsert = <T extends object>(list: readonly T[] = [], is: (one: T) => boolean, next: T) =>
    list.some(is) ? list.map((one) => (is(one) ? { ...one, ...next } : one)) : [...list, next]
  if (channel.of === 'shape') {
    return {
      ...animation,
      expressionchannels: upsert(animation.expressionchannels, ({ id }) => id === channel.id, {
        id: channel.id,
        animation: [...keys],
      }),
    }
  }
  if (channel.of === 'tie') {
    const { id, target } = channel
    return {
      ...animation,
      blendrules: upsert(animation.blendrules, (rule) => rule.id === id && rule.target === target, {
        id,
        target,
        animation: [...keys],
      }),
    }
  }
  const type = channel.of === 'side' ? 1 : 0
  const owner: PuppetAnimationBone | undefined =
    channel.of === 'bone'
      ? animation.bones?.find(({ id }) => id === channel.id)
      : animation.controllers?.find((one) => one.id === channel.id && one.type === type)
  const before = owner && Reflect.get(owner, channel.field)
  const field = isAxis(channel.field)
    ? {
        c0: axisKeys(before, 0),
        c1: axisKeys(before, 1),
        c2: axisKeys(before, 2),
        [`c${channel.axis}`]: keys,
      }
    : keys
  if (channel.of === 'bone') {
    return {
      ...animation,
      bones: upsert(animation.bones, ({ id }) => id === channel.id, {
        id: channel.id,
        [channel.field]: field,
      }),
    }
  }
  return {
    ...animation,
    controllers: upsert(
      animation.controllers,
      (one) => one.id === channel.id && one.type === type,
      { id: channel.id, type, [channel.field]: field },
    ),
  }
}

// The handles Wallpaper Engine gives a key: level, and as far as the gap allows
const EASED = { x: 1, y: 0, enabled: true }

/** Keys a value at a frame. The first key away from the start also keeps the value before it there. */
export function keyValue(
  animation: PuppetAnimation,
  channel: Channel,
  frame: number,
  value: number,
): PuppetAnimation {
  const keys = keysOf(animation, channel)
  const key = keys.find((one) => one.frame === frame)
  const eased = { front: EASED, back: { ...EASED, x: -1 } }
  const start =
    keys.length === 0 && frame > 0 ? [{ frame: 0, value: stillOf(channel), ...eased }] : []
  const others = keys.filter((one) => one.frame !== frame)
  return setKeys(
    animation,
    channel,
    [...start, ...others, { ...eased, ...key, frame, value }].toSorted((a, b) => a.frame - b.frame),
  )
}
export const removeKey = (animation: PuppetAnimation, channel: Channel, frame: number) =>
  setKeys(
    animation,
    channel,
    keysOf(animation, channel).filter((key) => key.frame !== frame),
  )
export const moveKey = (animation: PuppetAnimation, channel: Channel, from: number, to: number) =>
  setKeys(
    animation,
    channel,
    keysOf(animation, channel)
      .filter((key) => key.frame !== to || from === to)
      .map((key) => (key.frame === from ? { ...key, frame: to } : key))
      .toSorted((a, b) => a.frame - b.frame),
  )

/** How a key is reached and left: eased, in a straight line, or held until it. */
export type Ease = 'eased' | 'straight' | 'held'
export const easeOf = ({ step, back, front }: PuppetKey): Ease =>
  step
    ? 'held'
    : (back && back.enabled !== false && back.x) || (front && front.enabled !== false && front.x)
      ? 'eased'
      : 'straight'
export const setEase = (
  animation: PuppetAnimation,
  channel: Channel,
  frame: number,
  ease: Ease,
): PuppetAnimation =>
  setKeys(
    animation,
    channel,
    keysOf(animation, channel).map((key) => {
      if (key.frame !== frame) return key
      const { step: _, ...plain } = key
      const enabled = ease === 'eased'
      return {
        ...plain,
        ...(ease === 'held' && { step: true }),
        front: enabled ? EASED : { ...EASED, enabled },
        back: { ...EASED, x: -1, enabled },
      }
    }),
  )

/** Picks the drawing a group shows from a frame on. */
export const pickAppearance = (
  animation: PuppetAnimation,
  group: number,
  frame: number,
  appearance: number | null,
): PuppetAnimation => {
  const own = animation.appearanceselections?.find((one) => one.group === group)
  const keys = (own?.keys ?? []).filter((key) => key.frame !== frame)
  return {
    ...animation,
    appearanceselections: [
      ...(animation.appearanceselections ?? []).filter((one) => one.group !== group),
      {
        ...own,
        group,
        keys: (appearance === null ? keys : [...keys, { frame, appearance }]).toSorted(
          (a, b) => a.frame - b.frame,
        ),
      },
    ],
  }
}
