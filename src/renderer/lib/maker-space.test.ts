import { PerspectiveCamera, Vector3 } from 'three'
import * as fc from 'fast-check'
import { describe, expect, it } from 'vite-plus/test'
import type { MakerDocument, MakerLayer } from '@wallpaperx/contracts/maker'
import {
  MAKER_DEFAULT_PLACE,
  MAKER_DEFAULT_VIEW,
  type MakerCameraPose,
  type MakerPlace,
} from '@wallpaperx/contracts/maker-space'
import { placePoint } from '@wallpaperx/maker-space'
import { params } from '#test/helpers/arbitraries'
import { addGroupLayer, addLightLayer, addSolidLayer, removeLayer, setLayerGroup } from './maker'
import { duplicateLayer } from './maker-layers'
import {
  addCameraLayer,
  addCameraPath,
  cameraPose,
  changeCameraPath,
  keyCameraPath,
  layerGroup,
  matrixPlace,
  nearestTurn,
  placeAt,
  placeLayer,
  placeMatrix,
  spacePlane,
  worldMatrix,
  type CameraLayer,
} from './maker-space'
import { channels, configureAnimation, editKeys } from './maker-timeline'

const flat: MakerDocument = {
  version: 1,
  title: 'Scene',
  width: 1920,
  height: 1080,
  layers: [],
  properties: [],
}
const space: MakerDocument = { ...flat, space: MAKER_DEFAULT_VIEW }

const cameraOf = (document: MakerDocument): CameraLayer => {
  const layer = document.layers.find(({ kind }) => kind === 'camera')
  if (layer?.kind !== 'camera') throw new Error('No camera')
  return layer
}
const near = (actual: readonly number[], expected: readonly number[], digits = 3) =>
  expected.forEach((value, axis) => expect(actual[axis]).toBeCloseTo(value, digits))

describe('places', () => {
  const number = (limit: number) => fc.double({ min: -limit, max: limit, noNaN: true })
  it('put a point where their matrix does', () => {
    fc.assert(
      fc.property(
        fc.array(fc.tuple(number(9), number(180), number(3), number(50)), {
          minLength: 3,
          maxLength: 3,
        }),
        (axes) => {
          const [origin, rotation, scale, point] = [0, 1, 2, 3].map((part) => {
            const [x, y, z] = axes.map((axis) => axis[part])
            return [x, y, z] as [number, number, number]
          })
          const place = { origin, rotation, scale }
          const expected = new Vector3(...point).applyMatrix4(placeMatrix(place))
          near(placePoint(place, point), expected.toArray())
        },
      ),
      params(200),
    )
  })

  it('come back from the matrix they make, short of a quarter turn about Y', () => {
    fc.assert(
      fc.property(
        fc.tuple(number(50), number(50), number(50)),
        fc.tuple(number(170), number(85), number(170)),
        fc.double({ min: 0.1, max: 10, noNaN: true }),
        (origin, rotation, size) => {
          const place = matrixPlace(
            placeMatrix({ origin, rotation, scale: [size, size * 2, size / 2] }),
          )
          near(place.origin, origin)
          near(place.rotation, rotation, 1)
          near(place.scale, [size, size * 2, size / 2])
        },
      ),
      params(100),
    )
  })

  it('keep a layer where it is when it goes in a turned group and out again', () => {
    let document = addLightLayer(addGroupLayer(space))
    const [group, light] = document.layers
    document = placeLayer(
      document,
      group.id,
      { origin: [3, 1, 0], rotation: [0, 90, 20], scale: [2, 2, 2] },
      null,
    )
    document = placeLayer(document, light.id, { ...MAKER_DEFAULT_PLACE, origin: [1, 2, 3] }, null)
    const at = (from: MakerDocument) => {
      const layer = from.layers.find(({ id }) => id === light.id)
      if (!layer) throw new Error('The light is gone')
      return new Vector3().setFromMatrixPosition(worldMatrix(from, layer)).toArray()
    }
    const inside = setLayerGroup(document, light.id, group.id)
    expect(inside.layers.find(({ id }) => id === light.id)).toMatchObject({ parent: group.id })
    near(at(inside), [1, 2, 3])
    near(at(setLayerGroup(inside, light.id, undefined)), [1, 2, 3])
  })

  it('never put a group inside one of its own', () => {
    const document = addGroupLayer(addGroupLayer(space))
    const [outer, inner] = document.layers
    const nested = setLayerGroup(document, inner.id, outer.id)
    expect(nested.layers.find(({ id }) => id === inner.id)).toMatchObject({ parent: outer.id })
    const looped = setLayerGroup(nested, outer.id, inner.id)
    expect(looped.layers.find(({ id }) => id === outer.id)).not.toHaveProperty('parent')
  })
})

it('a copied group brings the groups in it, and what they hold', () => {
  let document = addLightLayer(addGroupLayer(addGroupLayer(space)))
  const [outer, inner, light] = document.layers.map(({ id }) => id)
  document = setLayerGroup(setLayerGroup(document, light, inner), inner, outer)
  const copied = duplicateLayer(document, outer).layers
  const fresh = copied.filter(({ id }) => ![outer, inner, light].includes(id))
  const copy = (kind: string, parent?: number) =>
    fresh.find((layer) => layer.kind === kind && layerGroup(layer) === parent)?.id
  const middle = copy('group', copy('group'))
  expect(fresh).toHaveLength(3)
  expect(middle).toBeDefined()
  expect(copy('light', middle)).toBeDefined()
})

describe('keys in depth', () => {
  const keyedLight = () => {
    const document = addLightLayer(space)
    const [light] = document.layers
    const [x] = channels(light, true, { space: true })
    return { document: editKeys(document, light.id, x, 30, { frame: 30, value: 4 }), id: light.id }
  }
  const layerOf = (document: MakerDocument, id: number): MakerLayer => {
    const layer = document.layers.find((candidate) => candidate.id === id)
    if (!layer) throw new Error('No layer')
    return layer
  }

  it('move a light, and moving it at a frame keys that frame', () => {
    const { document, id } = keyedLight()
    near(placeAt(document, layerOf(document, id), 1).origin, [4, 0, 0])
    const moved = placeLayer(document, id, { ...MAKER_DEFAULT_PLACE, origin: [7, 0, 0] }, 1)
    near(placeAt(moved, layerOf(moved, id), 1).origin, [7, 0, 0])
    near(placeAt(moved, layerOf(moved, id), 0).origin, [0, 0, 0])
  })

  it('stay where they are in the scene when the group they are in goes', () => {
    const { document: lit, id } = keyedLight()
    let document = addGroupLayer(lit)
    const group = document.layers[1].id
    const turned = { origin: [10, 1, 0], rotation: [0, 90, 0], scale: [2, 2, 2] } as MakerPlace
    document = placeLayer(document, group, turned, null)
    const inside = {
      ...document,
      layers: document.layers.map((layer) =>
        layer.id === id && layer.kind === 'light' ? { ...layer, parent: group } : layer,
      ),
    }
    const at = (from: MakerDocument, seconds: number) =>
      new Vector3().setFromMatrixPosition(worldMatrix(from, layerOf(from, id), seconds)).toArray()
    near(at(inside, 1), [10, 1, -8])
    const free = removeLayer(inside, group)
    for (const seconds of [0, 1]) near(at(free, seconds), at(inside, seconds))
    // Without a turn, only the axis with keys has them
    const shifted = placeLayer(inside, group, { ...MAKER_DEFAULT_PLACE, origin: [10, 0, 0] }, null)
    const loose = layerOf(removeLayer(shifted, group), id)
    expect('tracks' in loose && Object.keys(loose.tracks ?? {})).toEqual(['origin.0'])
  })

  it('are turned by the angles nearest to those shown', () => {
    near(nearestTurn([180, 60, 180], [0, 120, 0]), [0, 120, 0])
    near(nearestTurn([0, -170, 0], [0, 190, 0]), [0, 190, 0])
  })

  it('move along when the layer is placed without a frame', () => {
    const { document, id } = keyedLight()
    const moved = placeLayer(document, id, { ...MAKER_DEFAULT_PLACE, origin: [2, 5, 0] }, null)
    near(placeAt(moved, layerOf(moved, id), 0).origin, [2, 5, 0])
    near(placeAt(moved, layerOf(moved, id), 1).origin, [6, 5, 0])
  })
})

describe('cameras', () => {
  it('start where the editor looks from, seeing the same', () => {
    const camera = cameraOf(addCameraLayer(space))
    const { eye, center } = cameraPose(camera, undefined, 0, true)
    near(eye, MAKER_DEFAULT_VIEW.eye)
    const ahead = (from: readonly number[], to: readonly number[]) =>
      new Vector3(...to)
        .sub(new Vector3(...from))
        .normalize()
        .toArray()
    near(ahead(eye, center), ahead(MAKER_DEFAULT_VIEW.eye, MAKER_DEFAULT_VIEW.center))
  })

  it('go between the views keyed on a path', () => {
    const added = addCameraLayer(space)
    const document = addCameraPath(added, cameraOf(added))
    const { id, paths } = cameraOf(document)
    const rest = cameraPose(cameraOf(document), undefined, 0, true)
    const keyed = changeCameraPath(document, id, paths[0].id, (path) =>
      keyCameraPath(path, 60, { ...rest, eye: [9, 1, 2.9] }, true),
    )
    const camera = cameraOf(keyed)
    const at = (seconds: number) => cameraPose(camera, camera.paths[0], seconds, true).eye
    near(at(0), MAKER_DEFAULT_VIEW.eye)
    near(at(2), [9, 1, 2.9])
    expect(at(1)[0]).toBeGreaterThan(at(0)[0])
    // Once played it stays, rather than starting again
    near(at(5), [9, 1, 2.9])
  })

  it('share one clock between the channels of a path', () => {
    const added = addCameraLayer(space)
    const document = addCameraPath(added, cameraOf(added))
    const { id, paths } = cameraOf(document)
    const options = channels(cameraOf(document), true, { space: true, path: paths[0].id })
    const center = options.find(({ field }) => field === 'center.0')
    if (!center) throw new Error('No channel')
    const longer = configureAnimation(document, id, center, {
      ...center.owner.animations?.center,
      timing: { fps: 30, length: 300, mode: 'loop' },
    })
    expect(cameraOf(longer).paths[0].timing).toEqual({ fps: 30, length: 300, mode: 'loop' })
    expect(cameraOf(longer).paths[0].tracks).toEqual(paths[0].tracks)
  })

  it('pan and zoom a 2D scene from the middle of its canvas', () => {
    const document = addCameraLayer(addSolidLayer(flat))
    const pose = cameraPose(cameraOf(document), undefined, 0, false)
    expect(pose).toMatchObject({ eye: [0, 0, 0], zoom: 1 })
    const fields = channels(cameraOf(document), true).map(({ field }) => field)
    expect(fields).toEqual(['origin.0', 'origin.1', 'zoom.0'])
  })
})

it('a picture in depth is painted where it shows', () => {
  const picture: Extract<MakerLayer, { kind: 'image' }> = {
    kind: 'image',
    id: 1,
    name: 'Card',
    visible: true,
    origin: [0, 0],
    texture: 'card',
    size: [200, 100],
    scale: [1, 1],
    effects: [],
    place: { origin: [0, 0, 0], rotation: [0, 30, 10], scale: [0.01, 0.01, 0.01] },
  }
  const pose = { eye: [1, 1, 3], center: [0, 0, 0], up: [0, 1, 0], fov: 50, zoom: 1 } as const
  const view = {
    ...pose,
    eye: [...pose.eye],
    center: [...pose.center],
    up: [...pose.up],
  } as MakerCameraPose
  const plane = spacePlane(space, picture, view)
  // The picture's middle is what is looked at
  near(plane.pointAt(0.5, 0.5), [0, 0])
  // A corner in the scene, seen through the same camera, is that corner of the picture
  const camera = new PerspectiveCamera(50, 1920 / 1080, 0.01, 100)
  camera.position.set(1, 1, 3)
  camera.lookAt(0, 0, 0)
  camera.updateMatrixWorld()
  const corner = new Vector3(100, 50, 0).applyMatrix4(worldMatrix(space, picture)).project(camera)
  near(plane.pointAt((corner.x + 1) / 2, (1 - corner.y) / 2), [100, -50], 1)
})
