import type { MakerLayer } from '@wallpaperx/contracts/maker'
import type { MakerKey } from '@wallpaperx/contracts/maker-animation'
import {
  MAKER_CAMERA_CHANNELS,
  MAKER_DEFAULT_PLACE,
  type MakerCameraPath,
  type MakerCameraPose,
  type MakerPlace,
} from '@wallpaperx/contracts/maker-space'
import { vector } from './maker-scripts'

export const toRadians = (degrees: number) => (degrees * Math.PI) / 180

/** The scene fields a layer of a 3D scene sits by. */
export const placeFields = ({ origin, rotation, scale }: MakerPlace = MAKER_DEFAULT_PLACE) => ({
  origin: vector(...origin),
  angles: vector(...rotation.map(toRadians)),
  scale: vector(...scale),
})

/** One key with the straight or eased handles the scene format has. */
const nativeKey = ({ frame, value, linear, incoming = 0.5, outgoing = 0.5 }: MakerKey) => ({
  frame,
  value,
  back: { enabled: true, x: linear ? 0 : -2 * incoming, y: 0 },
  front: { enabled: true, x: linear ? 0 : 2 * outgoing, y: 0 },
})

/** The file a camera layer's paths are in, where Wallpaper Engine's editor puts it. */
export const cameraPathFile = (id: number) => `scripts/camera_paths_${id}.json`

/** One path as Wallpaper Engine 2.9 reads it: its channels beside the options they share. */
function nativePath({ id, name, hidden, timing, events, tracks }: MakerCameraPath) {
  const channels = MAKER_CAMERA_CHANNELS.flatMap((channel) => {
    const axes = channel === 'fov' || channel === 'zoom' ? 1 : 3
    const keys = Array.from({ length: axes }, (_, axis) => tracks[`${channel}.${axis}`] ?? [])
    if (!keys.some((axis) => axis.length > 0)) return []
    return [[channel, Object.fromEntries(keys.map((axis, i) => [`c${i}`, axis.map(nativeKey)]))]]
  })
  return {
    id,
    name,
    ...(hidden && { visible: false }),
    options: { ...timing, wraploop: timing.wraploop ?? false, ...(events && { events }) },
    ...Object.fromEntries(channels),
  }
}

type CameraLayer = Extract<MakerLayer, { kind: 'camera' }>

/** What a camera layer has in scene.json besides its place, and the file its paths go in. */
export function cameraFields(layer: CameraLayer) {
  return {
    camera: 'default',
    fov: layer.fov,
    zoom: layer.zoom,
    path: cameraPathFile(layer.id),
    queuemode: layer.order,
    repeatsequence: layer.repeat ?? true,
    disableaftercompletion: layer.disableAfter ?? false,
    backgroundplay: layer.background ?? true,
  }
}
export const cameraPaths = (layer: CameraLayer) => ({ paths: layer.paths.map(nativePath) })

/**
 * Shows a preview's scene from `pose` rather than through its camera layers, so the editor can look
 * around, or through a camera at one frame of a path.
 */
export function lookFrom(
  scene: {
    camera: Record<string, unknown>
    general: Record<string, unknown>
    objects: Record<string, unknown>[]
  },
  pose: MakerCameraPose,
  flat: boolean,
) {
  const hadCamera = scene.objects.some((object) => 'camera' in object)
  scene.objects = scene.objects.filter((object) => !('camera' in object))
  if (!flat) {
    Object.assign(scene.camera, {
      eye: vector(...pose.eye),
      center: vector(...pose.center),
      up: vector(...pose.up),
    })
    scene.general.fov = pose.fov
  } else if (hadCamera) {
    // A 2D scene is only panned, turned and zoomed by a camera layer. An older renderer has none
    const ids = scene.objects.map(({ id }) => Number(id) || 0)
    scene.objects.push({
      id: ids.includes(1) ? Math.max(...ids) + 1 : 1,
      name: 'Editor',
      camera: 'default',
      origin: vector(...pose.eye),
      angles: vector(0, 0, Math.atan2(-pose.up[0], pose.up[1])),
      zoom: pose.zoom,
    })
  }
}
