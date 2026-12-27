import { describe, expect, it } from 'vite-plus/test'
import type { MakerDocument, MakerLayer } from '@wallpaperx/contracts/maker'
import { MAKER_DEFAULT_PLACE, MAKER_DEFAULT_VIEW } from '@wallpaperx/contracts/maker-space'
import { starterScene } from './maker.starter'
import { bindDocument, buildProject } from '../../utils/maker-project'
import { readMdl } from '../../utils/mdl'

const read = (document: MakerDocument, name: string) => {
  const file = buildProject(document).files.find((candidate) => candidate.path === name)
  if (!file) throw new Error(`No ${name}`)
  return JSON.parse(String(file.data))
}
const objectOf = (scene: { objects: Record<string, unknown>[] }, id: number) =>
  scene.objects.find((object) => object.id === id)

const { document: starter, files } = starterScene('Three', 1920, 1080)
const camera = starter.layers.find(({ kind }) => kind === 'camera')
if (camera?.kind !== 'camera') throw new Error('The template has a camera')

describe('a 3D scene', () => {
  const scene = read(starter, 'scene.json')

  it('has a view and no canvas', () => {
    expect(scene.general.orthogonalprojection).toBeNull()
    expect(scene.general).toMatchObject({ fov: 50, nearz: 0.1, farz: 10000 })
    expect(scene.camera).toEqual({
      eye: '1.70000 1.00000 2.90000',
      center: '0.00000 0.00000 0.00000',
      up: '0.00000 1.00000 0.00000',
    })
  })

  it('starts from models the reader takes', () => {
    const models = files.filter(({ path }) => path.endsWith('.mdl'))
    expect(models).toHaveLength(2)
    for (const { data } of models) expect(readMdl(Buffer.from(data)).drawable).toBe(true)
  })

  it('writes camera paths where Wallpaper Engine keeps them', () => {
    expect(objectOf(scene, camera.id)).toMatchObject({
      camera: 'default',
      path: `scripts/camera_paths_${camera.id}.json`,
      queuemode: 'random',
    })
    const { paths } = read(starter, `scripts/camera_paths_${camera.id}.json`)
    expect(paths[0]).toMatchObject({
      name: 'Slow turn',
      options: { fps: 30, length: 360, mode: 'mirror' },
    })
    expect(paths[0].eye.c0.map(({ value }: { value: number }) => value)).toEqual([3, -3])
    // What a path does not key is the camera's own
    expect(paths[0]).not.toHaveProperty('fov')
  })

  it('places layers by three axes, in radians', () => {
    const layer: MakerLayer = {
      ...starter.layers[1],
      place: { origin: [1, 2, 3], rotation: [0, 90, 0], scale: [1, 2, 1] },
    }
    const placed = read({ ...starter, layers: [layer] }, 'scene.json')
    expect(objectOf(placed, layer.id)).toMatchObject({
      origin: '1.00000 2.00000 3.00000',
      angles: '0.00000 1.57080 0.00000',
      scale: '1.00000 2.00000 1.00000',
    })
  })

  it('moves the preview’s view without starting it again, and hides cameras from it', () => {
    const still = bindDocument(starter)
    const moved = bindDocument(starter, 0, {
      ...MAKER_DEFAULT_VIEW,
      eye: [5, 5, 5],
      fov: 80,
      zoom: 1,
    })
    expect(moved.shape).toBe(still.shape)
    expect(JSON.parse(moved.values).default).toMatchObject({
      WPX_view_eye: '5.00000 5.00000 5.00000',
      WPX_scene_fov: '80',
    })
    expect(still.files['scene.json']).not.toContain('"camera": "default"')
  })
})

describe('models and lights on a canvas', () => {
  const flat: MakerDocument = { ...starter, space: undefined, layers: [] }
  const light: Extract<MakerLayer, { kind: 'light' }> = {
    kind: 'light',
    id: 30,
    name: 'Lamp',
    visible: true,
    origin: [960, 540],
    shape: 'spot',
    color: '1 1 1',
    intensity: 2,
    radius: 500,
    depth: 100,
  }

  it('are written as before without keys or a group', () => {
    expect(objectOf(read({ ...flat, layers: [light] }, 'scene.json'), 30)).toMatchObject({
      origin: '960.00000 540.00000 100.00000',
      angles: '0.00000 1.57080 0.00000',
      innercone: 45,
    })
  })

  it('change live only what the installed renderer reads', () => {
    const document = { ...flat, layers: [light] }
    const wider = { ...flat, layers: [{ ...light, radius: 900 }] }
    const values = (inSpace: boolean) =>
      JSON.parse(bindDocument(document, 0, undefined, inSpace).values).default
    expect(values(true)).toMatchObject({ WPX_30_radius: '500', WPX_30_intensity: '2' })
    // linux-wallpaperengine 1.4 would light by its own default, so it starts again instead
    expect(values(false)).not.toHaveProperty('WPX_30_radius')
    expect(values(false)).toMatchObject({ WPX_30_intensity: '2' })
    const shape = (from: MakerDocument) => bindDocument(from, 0, undefined, false).shape
    expect(shape(wider)).not.toBe(shape(document))
  })

  it('are keyed in canvas pixels and scene radians', () => {
    const keyed = {
      ...light,
      tracks: {
        'origin.1': [
          { frame: 0, value: 540 },
          { frame: 30, value: 0 },
        ],
        'intensity.0': [
          { frame: 0, value: 0 },
          { frame: 30, value: 9 },
        ],
      },
    }
    const lamp = objectOf(read({ ...flat, layers: [keyed] }, 'scene.json'), 30)
    expect(lamp?.origin).toMatchObject({
      animation: { c1: [{ value: 540 }, { frame: 30, value: 1080 }] },
    })
    expect(lamp?.intensity).toMatchObject({ animation: { c0: [{ value: 0 }, { value: 9 }] } })
  })

  it('sit relative to their group', () => {
    const group: MakerLayer = {
      kind: 'group',
      id: 31,
      name: 'Group',
      visible: true,
      origin: [900, 500],
      place: MAKER_DEFAULT_PLACE,
    }
    const scene = read({ ...flat, layers: [{ ...light, parent: 31 }, group] }, 'scene.json')
    expect(objectOf(scene, 30)).toMatchObject({
      parent: 31,
      origin: '60.00000 -40.00000 100.00000',
    })
  })
})
