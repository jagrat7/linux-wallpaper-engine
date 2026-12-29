import * as path from 'node:path'
import {
  AnimationMixer,
  Euler,
  LoadingManager,
  Matrix4,
  Texture,
  Vector3,
  type AnimationClip,
  type BufferGeometry,
  type Loader,
  type Material,
  type Mesh,
  type Object3D,
  type SkinnedMesh,
} from 'three'
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js'
import { MTLLoader } from 'three/examples/jsm/loaders/MTLLoader.js'
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js'
import { resolveObjectURL } from 'node:buffer'
import { alignFbxKeys } from './fbx-keys'
import type { ModelBone, ModelClip, ModelData } from '@wallpaperx/puppet/model'
import { MAX_MESH_VERTICES } from './mdl-writer'

// Turns an OBJ or FBX file into the parts of a `.mdl`, with three.js reading the file itself.

export interface SceneMaterial {
  /** `#rrggbb`, which shows where it has no picture. */
  color: string
  /** The picture's file as the model names it, or its bytes when the file holds them. */
  picture?: { name: string } | { data: Buffer }
}

export interface ModelScene {
  /** Each mesh's `material` is the place of one in `materials`. */
  model: ModelData
  materials: SceneMaterial[]
}

const CLIP_FPS = 30
const MAX_CLIP_SECONDS = 120
const MAX_BONES = 512

/** Has the loaders keep what a picture is called instead of loading it, which takes a browser. */
function namingManager() {
  const names = {
    setPath: () => names,
    load(url: string) {
      const texture = new Texture()
      texture.name = url
      return texture
    },
  }
  return new LoadingManager().addHandler(/./, names as unknown as Loader)
}

/** The FBX loader puts pictures the file holds behind `window.URL`, which Node has without a window. */
function parseFbx(data: Buffer): Object3D & { animations: AnimationClip[] } {
  const scope = globalThis as { window?: unknown }
  const had = 'window' in scope
  if (!had) scope.window = globalThis
  try {
    const bytes = Uint8Array.from(alignFbxKeys(data)).buffer
    return new FBXLoader(namingManager()).parse(bytes, '')
  } finally {
    if (!had) delete scope.window
  }
}

/**
 * Reads a model file. `readSibling` gives the text of a file beside it, such as an OBJ's
 * materials. `animated` keeps bones and animations; without, it is the model as it rests.
 */
export async function readModelScene(
  file: string,
  data: Buffer,
  readSibling: (name: string) => Promise<string | null>,
  animated: boolean,
): Promise<ModelScene> {
  let root: Object3D
  try {
    if (path.extname(file).toLowerCase() === '.fbx') root = parseFbx(data)
    else {
      const text = data.toString('utf8')
      const loader = new OBJLoader()
      const library = /^mtllib\s+(.+?)\s*$/m.exec(text)?.[1]
      const materials = library && (await readSibling(library))
      if (materials) loader.setMaterials(new MTLLoader(namingManager()).parse(materials, ''))
      root = loader.parse(text)
    }
  } catch {
    throw new Error('That model file can’t be read')
  }
  root.updateMatrixWorld(true)
  return convert(root, animated)
}

const isMesh = (node: Object3D): node is Mesh => 'isMesh' in node
const isSkinned = (node: Object3D): node is SkinnedMesh => 'isSkinnedMesh' in node

async function convert(root: Object3D, animated: boolean): Promise<ModelScene> {
  const clips = animated ? root.animations.filter(({ duration }) => duration > 0) : []
  const { nodes, rest } =
    clips.length > 0
      ? skeletonOf(root, clips)
      : { nodes: [] as Object3D[], rest: new Map<Object3D, Matrix4>() }
  const parts = new Map<Material, ReturnType<typeof meshPart>>()
  root.traverse((node) => {
    if (!isMesh(node)) return
    // Without bones a skinned mesh stands as it was bound, like the rest
    const place = rest.get(node) ?? (isSkinned(node) ? node.bindMatrix : node.matrixWorld)
    const joint = nodes.indexOf(node)
    const materials = [node.material].flat()
    const geometry: BufferGeometry = node.geometry
    const corners = geometry.index?.count ?? geometry.attributes.position.count
    const groups =
      Array.isArray(node.material) && geometry.groups.length > 0
        ? geometry.groups
        : [{ start: 0, count: corners, materialIndex: 0 }]
    for (const { start, count, materialIndex = 0 } of groups) {
      const material = materials[materialIndex] ?? materials[0]
      if (!parts.has(material)) parts.set(material, meshPart())
      parts
        .get(material)
        ?.add(node, isSkinned(node) && nodes.length > 0 ? node.bindMatrix : place, {
          start,
          end: Math.min(start + count, corners),
          jointOf: (slot) =>
            isSkinned(node) ? nodes.indexOf(node.skeleton.bones[slot]) : Math.max(0, joint),
        })
    }
  })
  const used = [...parts].filter(([, part]) =>
    part.meshes.some(({ indices }) => indices.length > 0),
  )
  if (used.length === 0) throw new Error('That model file has nothing to draw')

  return {
    model: {
      meshes: used.flatMap(([, part], index) =>
        part.meshes.map(({ colors, ...mesh }) => ({
          ...mesh,
          // White all over says nothing
          ...(colors.some((value) => value < 1) && { colors }),
          material: String(index),
        })),
      ),
      bones: nodes.map((node): ModelBone => {
        const above = node.parent && rest.get(node.parent)
        const place = rest.get(node) ?? new Matrix4()
        const matrix = above ? above.clone().invert().multiply(place) : place
        return {
          name: node.name,
          parent: node.parent ? nodes.indexOf(node.parent) : -1,
          matrix: matrix.elements,
        }
      }),
      clips: clips.map((clip, index) => sampleClip(root, nodes, clip, index + 1)),
    },
    materials: await Promise.all(used.map(([material]) => describe(material))),
  }
}

/** What animations move, with everything above it, and where each is before they do. */
function skeletonOf(root: Object3D, clips: AnimationClip[]) {
  const bound = new Map<Object3D, Matrix4>()
  const moved = new Set<Object3D>()
  root.traverse((node) => {
    if (isSkinned(node)) {
      node.skeleton.bones.forEach((bone, index) => {
        moved.add(bone)
        bound.set(bone, node.skeleton.boneInverses[index].clone().invert())
      })
    } else if (isMesh(node)) moved.add(node)
  })
  for (const { tracks } of clips) {
    for (const { name } of tracks) {
      const node = root.getObjectByName(name.slice(0, name.lastIndexOf('.')))
      if (node) moved.add(node)
    }
  }
  for (const node of moved) node.traverseAncestors((above) => moved.add(above))
  const nodes: Object3D[] = []
  // From the top down, so each comes after the one it hangs on
  root.traverse((node) => void (moved.has(node) && nodes.push(node)))
  if (nodes.length > MAX_BONES)
    throw new Error(`That model has more than ${MAX_BONES} moving parts`)
  const rest = new Map<Object3D, Matrix4>()
  for (const node of nodes) {
    const above = node.parent && rest.get(node.parent)
    rest.set(
      node,
      bound.get(node) ?? (above ? above.clone().multiply(node.matrix) : node.matrix.clone()),
    )
  }
  return { nodes, rest }
}

/** Collects the triangles one material draws, in as many meshes as their points need. */
function meshPart() {
  const fresh = () => ({
    positions: [] as number[],
    normals: [] as number[],
    uvs: [] as number[],
    indices: [] as number[],
    joints: [] as number[],
    weights: [] as number[],
    colors: [] as number[],
  })
  const meshes = [fresh()]
  let seen = new Map<string, number>()
  const add = (
    node: Mesh,
    place: Matrix4,
    { start, end, jointOf }: { start: number; end: number; jointOf: (slot: number) => number },
  ) => {
    const { index, attributes } = node.geometry
    const { position, normal, uv, color, skinIndex, skinWeight } = attributes
    const turn = place.clone().invert().transpose()
    const flipped = place.determinant() < 0
    for (let corner = start; corner + 2 < end; corner += 3) {
      if (seen.size + 3 > MAX_MESH_VERTICES) {
        meshes.push(fresh())
        seen = new Map()
      }
      const mesh = meshes[meshes.length - 1]
      // A mirrored part has its triangles inside out
      for (const step of flipped ? [0, 2, 1] : [0, 1, 2]) {
        const vertex = index ? index.getX(corner + step) : corner + step
        const point = new Vector3().fromBufferAttribute(position, vertex).applyMatrix4(place)
        const facing = normal
          ? new Vector3().fromBufferAttribute(normal, vertex).transformDirection(turn)
          : new Vector3()
        const picture = uv ? [uv.getX(vertex), 1 - uv.getY(vertex)] : [0, 0]
        const slots = [0, 1, 2, 3]
        const weights = skinWeight
          ? slots.map((slot) => skinWeight.getComponent(vertex, slot))
          : [1, 0, 0, 0]
        const joints = skinIndex
          ? slots.map((slot) => Math.max(0, jointOf(skinIndex.getComponent(vertex, slot))))
          : [jointOf(0), 0, 0, 0]
        const painted = color
          ? [0, 1, 2, 3].map((part) =>
              part < color.itemSize ? color.getComponent(vertex, part) : 1,
            )
          : [1, 1, 1, 1]
        const values = [
          ...point.toArray(),
          ...facing.toArray(),
          ...picture,
          ...joints,
          ...weights,
          ...painted,
        ]
        const key = values.join()
        let place_ = seen.get(key)
        if (place_ === undefined) {
          place_ = seen.size
          seen.set(key, place_)
          mesh.positions.push(...point.toArray())
          mesh.normals.push(...facing.toArray())
          mesh.uvs.push(...picture)
          mesh.colors.push(...painted)
          mesh.joints.push(...joints)
          mesh.weights.push(...weights)
        }
        mesh.indices.push(place_)
      }
    }
  }
  return { meshes, add }
}

/** Every bone's place, turn and scale at each frame of an animation. */
function sampleClip(root: Object3D, nodes: Object3D[], clip: AnimationClip, id: number): ModelClip {
  const frames = Math.max(1, Math.round(Math.min(clip.duration, MAX_CLIP_SECONDS) * CLIP_FPS))
  const mixer = new AnimationMixer(root)
  mixer.clipAction(clip).play()
  const tracks = nodes.map(() => [] as number[])
  const last = nodes.map(() => [0, 0, 0])
  for (let frame = 0; frame <= frames; frame++) {
    // Just short of the end, which a looping action takes for its start
    mixer.setTime(Math.min(frame / CLIP_FPS, clip.duration - 1e-4))
    nodes.forEach((node, index) => {
      const { x, y, z } = new Euler().setFromQuaternion(node.quaternion, 'ZYX')
      // The same turn has many angles; the nearest to the last frame's keeps it from spinning round
      const near = (angles: number[]) =>
        angles.map((angle, axis) => {
          const turns = Math.round((last[index][axis] - angle) / (Math.PI * 2))
          return angle + turns * Math.PI * 2
        })
      const away = (angles: number[]) =>
        angles.reduce((sum, angle, axis) => sum + Math.abs(angle - last[index][axis]), 0)
      const choices = [near([x, y, z]), near([x + Math.PI, Math.PI - y, z + Math.PI])]
      last[index] = away(choices[0]) <= away(choices[1]) ? choices[0] : choices[1]
      tracks[index].push(...node.position.toArray(), ...last[index], ...node.scale.toArray())
    })
  }
  mixer.stopAllAction()
  return { id, name: clip.name || `Animation ${id}`, mode: 'loop', fps: CLIP_FPS, frames, tracks }
}

async function describe(material: Material): Promise<SceneMaterial> {
  const { color, map } = material as Material & {
    color?: { getHexString: () => string }
    map?: Texture | null
  }
  const look = { color: `#${color?.getHexString() ?? 'ffffff'}` }
  if (!map?.name) return look
  if (!map.name.startsWith('blob:')) return { ...look, picture: { name: map.name } }
  const held = resolveObjectURL(map.name)
  URL.revokeObjectURL(map.name)
  return held ? { ...look, picture: { data: Buffer.from(await held.arrayBuffer()) } } : look
}
