import {
  MAKER_SCENE_SECTIONS,
  type MakerDocument,
  type MakerLayer,
} from '@wallpaperx/contracts/maker'
import {
  MAKER_DEFAULT_PLACE,
  type MakerPlace,
  type MakerVector,
  type MakerView,
} from '@wallpaperx/contracts/maker-space'

/** The option sections a scene has: `space` tells whether it is a 3D one. */
export const makerSceneSections = (space: boolean) =>
  MAKER_SCENE_SECTIONS.filter(({ only }) => !only || only === (space ? '3d' : '2d'))

const toDegrees = (radians: number) => (radians * 180) / Math.PI

/** The turn that has an object's -Z point where a view looks, in degrees; a view's roll is left out. */
export function viewRotation({ eye, center }: MakerView): MakerVector {
  const [x, y, z] = center.map((value, axis) => value - eye[axis])
  return [toDegrees(Math.atan2(y, Math.hypot(x, z))), toDegrees(Math.atan2(-x, -z)), 0]
}

/** Where a point of something is once that has a place: scaled, then turned about X, Y and Z. */
export function placePoint({ origin, rotation, scale }: MakerPlace, point: MakerVector) {
  const [a, b, c] = rotation.map((angle) => (angle * Math.PI) / 180)
  let [x, y, z] = point.map((value, axis) => value * scale[axis])
  ;[y, z] = [y * Math.cos(a) - z * Math.sin(a), y * Math.sin(a) + z * Math.cos(a)]
  ;[x, z] = [x * Math.cos(b) + z * Math.sin(b), z * Math.cos(b) - x * Math.sin(b)]
  ;[x, y] = [x * Math.cos(c) - y * Math.sin(c), x * Math.sin(c) + y * Math.cos(c)]
  return [x + origin[0], y + origin[1], z + origin[2]] satisfies MakerVector
}

/** The place of a part of a picture, `x` and `y` pixels right of and below the picture's middle. */
export const partPlace = (place: MakerPlace, [x, y]: readonly [number, number]): MakerPlace => ({
  ...place,
  origin: placePoint(place, [x, -y, 0]),
})

/** How long the longest side of something new is, in scene units: about a third of the view's height. */
const NEW_SIZE = 1.5
const uniform = (scale: number): MakerVector => [scale, scale, scale]

/**
 * A new layer where the view of a 3D scene looks, at a size that fits it. Pictures, captions and
 * particles are measured in pixels, which are scene units there. A layer of a 2D scene is left as is.
 */
export function placeNew<L extends MakerLayer>(
  document: Pick<MakerDocument, 'space'>,
  layer: L,
  ownSize = false,
): L {
  const { space } = document
  if (!space) return layer
  const place: MakerPlace = { ...MAKER_DEFAULT_PLACE, origin: [...space.center] }
  switch (layer.kind) {
    case 'image':
    case 'solid':
      return { ...layer, place: { ...place, scale: uniform(NEW_SIZE / Math.max(...layer.size)) } }
    case 'text':
    case 'particle':
      return { ...layer, place: { ...place, scale: uniform(NEW_SIZE / 500) } }
    case 'model': {
      // Kept at its own size when that can be seen; models come in any unit
      const fits = ownSize || (layer.extent > NEW_SIZE / 5 && layer.extent < NEW_SIZE * 5)
      return { ...layer, place: { ...place, scale: uniform(fits ? 1 : NEW_SIZE / layer.extent) } }
    }
    case 'light': {
      const [x, y, z] = space.center
      return {
        ...layer,
        radius: 12,
        length: 2,
        place: { ...place, origin: [x + 1.5, y + 3, z + 2] },
      }
    }
    case 'sprite':
      return { ...layer, place }
    case 'camera':
      return {
        ...layer,
        place: { ...place, origin: [...space.eye], rotation: viewRotation(space) },
      }
    default:
      return { ...layer, place }
  }
}
