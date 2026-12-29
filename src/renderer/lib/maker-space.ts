import { Euler, MathUtils, Matrix3, Matrix4, PerspectiveCamera, Quaternion, Vector3 } from 'three'
import { nextMakerId, type MakerDocument, type MakerLayer } from '@wallpaperx/contracts/maker'
import {
  curveKeys,
  DEFAULT_TIMING,
  playbackFrame,
  sampleKeys,
  type MakerKey,
  type MakerTiming,
  type MakerTracks,
} from '@wallpaperx/contracts/maker-animation'
import {
  MAKER_CAMERA_FOV,
  MAKER_DEFAULT_PLACE,
  MAKER_PATH_TIMING,
  type MakerCameraChannel,
  type MakerCameraPath,
  type MakerCameraPose,
  type MakerPlace,
  type MakerVector,
} from '@wallpaperx/contracts/maker-space'
import { placeNew } from '@wallpaperx/maker-space'

/** The group a layer is in, if it is in one. */
export const layerGroup = (layer: MakerLayer): number | undefined =>
  'parent' in layer ? layer.parent : undefined

export type CameraLayer = Extract<MakerLayer, { kind: 'camera' }>

// scene.json turns about X, then Y, then Z of the space the object is in
const ORDER = 'ZYX'

export const placeMatrix = ({ origin, rotation, scale }: MakerPlace) => {
  const [x, y, z] = rotation.map(MathUtils.degToRad)
  return new Matrix4().compose(
    new Vector3(...origin),
    new Quaternion().setFromEuler(new Euler(x, y, z, ORDER)),
    new Vector3(...scale),
  )
}

const tidy = (value: number) => Math.round(value * 1e5) / 1e5 || 0
export const toVector = ({ x, y, z }: { x: number; y: number; z: number }): MakerVector => [
  tidy(x),
  tidy(y),
  tidy(z),
]

/** Of the angles that turn something the same way, the nearest to `like`, so an animation goes on from there. */
export function nearestTurn([x, y, z]: MakerVector, like: MakerVector): MakerVector {
  const forms = [
    [x, y, z],
    [x + 180, 180 - y, z + 180],
  ].map((form) => form.map((angle, axis) => angle + Math.round((like[axis] - angle) / 360) * 360))
  const far = (form: number[]) =>
    form.reduce((sum, angle, axis) => sum + Math.abs(angle - like[axis]), 0)
  const [a, b, c] = far(forms[1]) < far(forms[0]) - 1e-6 ? forms[1] : forms[0]
  return [tidy(a), tidy(b), tidy(c)]
}

/**
 * The place a matrix puts something at, with its angles near those of `like`, if given. A slant, which a
 * turned group scaled unevenly gives, is lost.
 */
export function matrixPlace(matrix: Matrix4, like?: MakerPlace): MakerPlace {
  const origin = new Vector3()
  const turn = new Quaternion()
  const scale = new Vector3()
  matrix.decompose(origin, turn, scale)
  const { x, y, z } = new Euler().setFromQuaternion(turn, ORDER)
  const rotation = toVector({
    x: MathUtils.radToDeg(x),
    y: MathUtils.radToDeg(y),
    z: MathUtils.radToDeg(z),
  })
  return {
    origin: toVector(origin),
    rotation: like ? nearestTurn(rotation, like.rotation) : rotation,
    scale: toVector(scale),
  }
}

/** Where a layer is in a 3D scene, through every group it is in. */
export const worldMatrix = (document: MakerDocument, layer: MakerLayer, seconds = 0): Matrix4 =>
  groupMatrix(document, layer, seconds).multiply(placeMatrix(placeAt(document, layer, seconds)))

/** Where the group a layer is in is in the scene. */
export const groupMatrix = (document: MakerDocument, layer: MakerLayer, seconds = 0) => {
  const group = document.layers.find(({ id }) => id === layerGroup(layer))
  return group ? worldMatrix(document, group, seconds) : new Matrix4()
}

const FIELDS = { origin: 'origin', rotation: 'angles', scale: 'scale' } as const
const PLACE_KEYS = ['origin', 'rotation', 'scale'] as const
const animated = (layer: MakerLayer) =>
  'tracks' in layer ? { tracks: layer.tracks ?? {}, animations: layer.animations ?? {} } : null

/** A layer's place `seconds` into its animations. */
export function placeAt(document: MakerDocument, layer: MakerLayer, seconds: number): MakerPlace {
  const place = layer.place ?? MAKER_DEFAULT_PLACE
  const keyed = animated(layer)
  if (!keyed) return place
  const at = (part: (typeof PLACE_KEYS)[number]) => {
    const settings = keyed.animations[FIELDS[part]]
    const timing = settings?.timing ?? document.timing ?? DEFAULT_TIMING
    const elapsed = seconds * timing.fps
    const frame =
      Math.abs(elapsed - timing.length) < 1e-6 ? timing.length : playbackFrame(elapsed, timing)
    return place[part].map((base, axis) => {
      const keys = keyed.tracks[`${FIELDS[part]}.${axis}`]
      if (!keys?.length) return base
      return sampleKeys(curveKeys(keys, timing), frame, 0) + (settings?.relative ? base : 0)
    }) as MakerVector
  }
  return { origin: at('origin'), rotation: at('rotation'), scale: at('scale') }
}

/**
 * Puts a layer at a place shown `seconds` in. What has keys gets one at that frame; without a
 * frame its whole motion moves along instead.
 */
export function placeLayer(
  document: MakerDocument,
  id: number,
  next: MakerPlace,
  seconds: number | null,
): MakerDocument {
  return {
    ...document,
    layers: document.layers.map((layer) => {
      if (layer.id !== id) return layer
      const place = { ...(layer.place ?? MAKER_DEFAULT_PLACE) }
      const shown = placeAt(document, layer, seconds ?? 0)
      const keyed = animated(layer)
      const tracks = { ...keyed?.tracks }
      for (const part of PLACE_KEYS) {
        const settings = keyed?.animations[FIELDS[part]]
        const timing = settings?.timing ?? document.timing ?? DEFAULT_TIMING
        const values = [...place[part]] as MakerVector
        next[part].forEach((value, axis) => {
          const moved = value - shown[part][axis]
          if (Math.abs(moved) < 1e-6) return
          const field = `${FIELDS[part]}.${axis}`
          const keys = tracks[field] ?? []
          if (!keys.length || (seconds === null && settings?.relative)) values[axis] += moved
          else if (seconds === null)
            tracks[field] = keys.map((key) => ({ ...key, value: tidy(key.value + moved) }))
          else {
            const frame = Math.round(playbackFrame(seconds * timing.fps, timing))
            const key = {
              ...keys.find((candidate) => candidate.frame === frame),
              frame,
              value: tidy(value - (settings?.relative ? place[part][axis] : 0)),
            }
            tracks[field] = [...keys.filter((other) => other.frame !== frame), key].toSorted(
              (a, b) => a.frame - b.frame,
            )
          }
          values[axis] = tidy(values[axis])
        })
        place[part] = values
      }
      return { ...layer, place, ...(keyed && Object.keys(tracks).length > 0 && { tracks }) }
    }),
  }
}

/** The keys of all three axes of a property, once what moves one moves the others too. */
function convertKeys(
  tracks: MakerTracks,
  field: string,
  base: MakerVector,
  timing: MakerTiming,
  convert: (value: MakerVector, before: MakerVector | null) => MakerVector,
) {
  const axes = [0, 1, 2].map((axis) => tracks[`${field}.${axis}`] ?? [])
  const frames = [...new Set(axes.flat().map(({ frame }) => frame))].toSorted((a, b) => a - b)
  let before: MakerVector | null = null
  const moved: MakerKey[][] = [[], [], []]
  for (const frame of frames) {
    const [x, y, z] = axes.map((keys, axis) =>
      keys.length ? sampleKeys(curveKeys(keys, timing), frame, 0) : base[axis],
    )
    const next = convert([x, y, z], before)
    before = next
    const eased = axes.flat().find((key) => key.frame === frame)
    next.forEach((value, axis) =>
      moved[axis].push({
        ...(axes[axis].find((key) => key.frame === frame) ?? eased),
        frame,
        value: tidy(value),
      }),
    )
  }
  return Object.fromEntries(
    moved.flatMap((keys, axis) => (keys.length ? [[`${field}.${axis}`, keys]] : [])),
  )
}

/** Puts a layer in a group, or out of any, leaving it and its animations where they are in the scene. */
export function regroupInSpace<L extends MakerLayer>(
  document: MakerDocument,
  layer: L,
  group?: MakerLayer,
): L {
  const change = groupMatrix(document, layer)
  if (group) change.premultiply(worldMatrix(document, group).invert())
  const base = layer.place ?? MAKER_DEFAULT_PLACE
  const place = matrixPlace(change.clone().multiply(placeMatrix(base)), base)
  const keyed = animated(layer)
  if (!keyed) return { ...layer, parent: group?.id, place }

  const [shift, turn, size] = [new Vector3(), new Quaternion(), new Vector3()]
  change.decompose(shift, turn, size)
  const turns = Math.abs(turn.w) < 1 - 1e-9
  const timingOf = (field: string) =>
    keyed.animations[field]?.timing ?? document.timing ?? DEFAULT_TIMING
  // Relative keys are kept as what they add to the place, so they are converted with it and without
  const converted = (
    part: 'origin' | 'rotation' | 'scale',
    convert: (value: MakerVector, before: MakerVector | null) => MakerVector,
  ) => {
    const field = FIELDS[part]
    const relative = keyed.animations[field]?.relative ?? false
    const rest: MakerVector = relative ? [0, 0, 0] : base[part]
    const settled: MakerVector = relative ? [0, 0, 0] : place[part]
    const moved = convertKeys(keyed.tracks, field, rest, timingOf(field), (value, before) => {
      if (!relative) return convert(value, before)
      const add = (a: MakerVector, b: MakerVector, sign: number): MakerVector => [
        a[0] + b[0] * sign,
        a[1] + b[1] * sign,
        a[2] + b[2] * sign,
      ]
      const whole = convert(add(value, base[part], 1), before && add(before, place[part], 1))
      return add(whole, place[part], -1)
    })
    // An axis that had no keys and stays where it is needs none
    return Object.fromEntries(
      Object.entries(moved).filter(
        ([name, keys], axis) =>
          keyed.tracks[name]?.length ||
          keys.some(({ value }) => Math.abs(value - settled[axis]) > 1e-4),
      ),
    )
  }
  const still = change.equals(new Matrix4())
  const tracks: MakerTracks = still
    ? keyed.tracks
    : {
        ...keyed.tracks,
        ...converted('origin', (value) => toVector(new Vector3(...value).applyMatrix4(change))),
        ...(turns &&
          converted('rotation', (rotation, before) => {
            const own = placeMatrix({ ...MAKER_DEFAULT_PLACE, rotation })
            const whole = new Matrix4().makeRotationFromQuaternion(turn).multiply(own)
            const like = { ...MAKER_DEFAULT_PLACE, rotation: before ?? rotation }
            return matrixPlace(whole, like).rotation
          })),
        ...converted('scale', ([x, y, z]) => [x * size.x, y * size.y, z * size.z]),
      }
  return {
    ...layer,
    parent: group?.id,
    place,
    ...(Object.keys(tracks).length > 0 && { tracks }),
  }
}

/** What a camera layer sees by itself: from its place along its own -Z, or the canvas around it. */
export function cameraRest(
  layer: CameraLayer,
  space: boolean,
  /** Where the group it is in is. */
  group = new Matrix4(),
): MakerCameraPose {
  const { fov, zoom } = layer
  if (!space) {
    const eye: MakerVector = [layer.origin[0], layer.origin[1], 0]
    return { eye, center: [eye[0], eye[1], -1], up: [0, 1, 0], fov, zoom }
  }
  const matrix = group.clone().multiply(placeMatrix(layer.place ?? MAKER_DEFAULT_PLACE))
  const eye = new Vector3().setFromMatrixPosition(matrix)
  const ahead = new Vector3(0, 0, -1).transformDirection(matrix)
  const up = new Vector3(0, 1, 0).transformDirection(matrix)
  return { eye: toVector(eye), center: toVector(ahead.add(eye)), up: toVector(up), fov, zoom }
}

/** What a camera sees `seconds` into a path; what the path has no keys for is the camera's own. */
export function cameraPose(
  layer: CameraLayer,
  path: MakerCameraPath | undefined,
  seconds: number,
  space: boolean,
  group?: Matrix4,
): MakerCameraPose {
  const rest = cameraRest(layer, space, group)
  if (!path) return rest
  const { timing, tracks } = path
  const elapsed = seconds * timing.fps
  const frame =
    Math.abs(elapsed - timing.length) < 1e-6 ? timing.length : playbackFrame(elapsed, timing)
  const at = (channel: MakerCameraChannel, axis: number, fallback: number) =>
    sampleKeys(curveKeys(tracks[`${channel}.${axis}`] ?? [], timing), frame, fallback)
  const vector = (channel: 'eye' | 'center' | 'up') =>
    rest[channel].map((value, axis) => at(channel, axis, value)) as MakerVector
  return {
    eye: vector('eye'),
    center: vector('center'),
    up: vector('up'),
    fov: at('fov', 0, rest.fov),
    zoom: at('zoom', 0, rest.zoom),
  }
}

export const changeCamera = (
  document: MakerDocument,
  layerId: number,
  update: (layer: CameraLayer) => CameraLayer,
) => ({
  ...document,
  layers: document.layers.map((layer) =>
    layer.id === layerId && layer.kind === 'camera' ? update(layer) : layer,
  ),
})

export const changeCameraPath = (
  document: MakerDocument,
  layerId: number,
  pathId: number,
  update: (path: MakerCameraPath) => MakerCameraPath,
) =>
  changeCamera(document, layerId, (layer) => ({
    ...layer,
    paths: layer.paths.map((path) => (path.id === pathId ? update(path) : path)),
  }))

/** Keys a path at a frame with a whole view, so the camera is there then. */
export function keyCameraPath(
  path: MakerCameraPath,
  frame: number,
  pose: MakerCameraPose,
  space: boolean,
): MakerCameraPath {
  const values: [string, number][] = space
    ? [
        ...(['eye', 'center', 'up'] as const).flatMap((channel) =>
          pose[channel].map((value, axis): [string, number] => [`${channel}.${axis}`, value]),
        ),
        // Only a path that changes its field of view keeps one of its own
        ...(path.tracks['fov.0'] ? [['fov.0', pose.fov] as [string, number]] : []),
      ]
    : [
        ['eye.0', pose.eye[0]],
        ['eye.1', pose.eye[1]],
        ['zoom.0', pose.zoom],
      ]
  const tracks = { ...path.tracks }
  for (const [field, value] of values) {
    const others = (tracks[field] ?? []).filter((key) => key.frame !== frame)
    const before = tracks[field]?.find((key) => key.frame === frame)
    tracks[field] = [...others, { ...before, frame, value: tidy(value) }].toSorted(
      (a, b) => a.frame - b.frame,
    )
  }
  return { ...path, tracks }
}

/** Adds a path that starts where the camera is. */
export function addCameraPath(document: MakerDocument, layer: CameraLayer): MakerDocument {
  const space = document.space !== undefined
  const group = space ? groupMatrix(document, layer) : undefined
  const path: MakerCameraPath = {
    id: nextMakerId(document),
    name: `Path ${layer.paths.length + 1}`,
    timing: MAKER_PATH_TIMING,
    tracks: {},
  }
  return changeCamera(document, layer.id, (current) => ({
    ...current,
    paths: [...current.paths, keyCameraPath(path, 0, cameraRest(current, space, group), space)],
  }))
}

export function addCameraLayer(document: MakerDocument): MakerDocument {
  const layer: CameraLayer = {
    kind: 'camera',
    id: nextMakerId(document),
    name: 'Camera',
    visible: true,
    // In a 2D scene, how far the view is moved off the middle of the canvas
    origin: [0, 0],
    fov: MAKER_CAMERA_FOV,
    zoom: 1,
    order: 'random',
    paths: [],
  }
  return { ...document, layers: [...document.layers, placeNew(document, layer)] }
}

/**
 * Where a picture of a 3D scene shows over the preview: `css` puts a one-pixel box from the
 * preview's middle there, and `pointAt` finds the spot on the picture under a share of the preview,
 * from the picture's middle in its own pixels.
 */
export function spacePlane(
  document: MakerDocument,
  layer: Extract<MakerLayer, { kind: 'image' }>,
  { eye, center, up, fov }: MakerCameraPose,
) {
  const camera = new PerspectiveCamera(fov, document.width / document.height, 0.01, 10_000)
  camera.position.set(...eye)
  camera.up.set(...up)
  camera.lookAt(...center)
  camera.updateMatrixWorld()
  const [width, height] = layer.size
  // From the picture's own pixels, counting down, to the view's -1 to 1
  const project = camera.projectionMatrix
    .clone()
    .multiply(camera.matrixWorldInverse)
    .multiply(worldMatrix(document, layer))
    .multiply(new Matrix4().makeScale(1, -1, 1))
  const e = project.elements
  // x, y and w of a point (u, v) of the picture's plane
  const rows = [0, 1, 3].map((row) => [e[row], e[row + 4], e[row + 12]])
  const inverse = new Matrix3()
    .set(
      rows[0][0],
      rows[0][1],
      rows[0][2],
      rows[1][0],
      rows[1][1],
      rows[1][2],
      rows[2][0],
      rows[2][1],
      rows[2][2],
    )
    .invert()
  // A box of one pixel stands for the whole picture; cqw and cqh are the preview's sides
  const columns = [
    [rows[0][0] * width, -rows[1][0] * width, 0, rows[2][0] * width],
    [rows[0][1] * height, -rows[1][1] * height, 0, rows[2][1] * height],
    [0, 0, 1, 0],
    [rows[0][2], -rows[1][2], 0, rows[2][2]],
  ]
  return {
    css: `translate(-50%, -50%) scale(50cqw, 50cqh) matrix3d(${columns.flat().join(',')})`,
    /** How much of the preview's width a pixel in the picture's middle takes. */
    scale: Math.hypot(rows[0][0], rows[1][0]) / Math.abs(rows[2][2] || 1) / 2,
    pointAt: (x: number, y: number): [number, number] => {
      const spot = new Vector3(x * 2 - 1, 1 - y * 2, 1).applyMatrix3(inverse)
      // Behind the viewer it is on no picture
      return spot.z > 0 ? [spot.x / spot.z, spot.y / spot.z] : [Infinity, Infinity]
    },
  }
}
