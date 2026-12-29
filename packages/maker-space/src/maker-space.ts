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
