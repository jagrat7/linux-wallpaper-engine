import type { MakerDocument, MakerLayer } from '@wallpaperx/contracts/maker'
import {
  MAKER_CAMERA_FOV,
  MAKER_DEFAULT_PLACE,
  MAKER_DEFAULT_VIEW,
  MAKER_PATH_TIMING,
} from '@wallpaperx/contracts/maker-space'
import { viewRotation } from '@wallpaperx/maker-space'
import { readLook } from '../../utils/maker-material'
import { makerJson, type MakerFile } from '../../utils/maker-project'
import type { ModelMesh } from '@wallpaperx/puppet/model'
import { writeMdl } from '../../utils/mdl-writer'

// The 3D scene template. Wallpaper Engine builds its own in code (`USE_TEMPLATE_3D` in
// wallpaperui.dll) and ships no files for it, so this one is ours: something to light and look at.

/** A flat, single-colour material that takes the scene's lights and shadows. */
const plainPass = (color: string) => ({
  blending: 'normal',
  cullmode: 'normal',
  depthtest: 'enabled',
  depthwrite: 'enabled',
  shader: 'generic4',
  combos: { LIGHTING: 1, FOG: 1 },
  constantshadervalues: { color, metallic: 0, roughness: 0.7 },
  textures: ['util/white'],
})

/** A box around the origin, each side with corners of its own so its edges stay sharp. */
function box(material: string, [width, height, depth]: [number, number, number]): ModelMesh {
  const positions: number[] = []
  const normals: number[] = []
  const uvs: number[] = []
  const indices: number[] = []
  const half = [width / 2, height / 2, depth / 2]
  for (const axis of [0, 1, 2]) {
    for (const side of [-1, 1]) {
      const [across, up] = [(axis + 1) % 3, (axis + 2) % 3]
      const first = positions.length / 3
      for (const [u, v] of [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ]) {
        const corner = [0, 0, 0]
        corner[axis] = side * half[axis]
        corner[across] = u * side * half[across]
        corner[up] = v * half[up]
        positions.push(...corner)
        normals.push(...[0, 1, 2].map((other) => (other === axis ? side : 0)))
        uvs.push((u + 1) / 2, (1 - v) / 2)
      }
      indices.push(...[0, 1, 2, 0, 2, 3].map((index) => first + index))
    }
  }
  return { material, positions, normals, uvs, indices }
}

/** The document and files of a new 3D scene: a cube on a floor, a light, and a camera. */
export function starterScene(
  title: string,
  width: number,
  height: number,
): { document: MakerDocument; files: MakerFile[] } {
  const solids = [
    { name: 'Floor', stem: 'starter_floor', size: [8, 0.1, 8], color: '0.55 0.56 0.6', y: -0.05 },
    { name: 'Cube', stem: 'starter_cube', size: [1, 1, 1], color: '0.95 0.45 0.2', y: 0.5 },
  ] as const
  const layer = (id: number, name: string) => ({
    id,
    name,
    visible: true,
    origin: [width / 2, height / 2] as [number, number],
  })
  const layers: MakerLayer[] = solids.map(({ name, stem, size, y, color }, index) => ({
    ...layer(17 + index, name),
    kind: 'model',
    model: `models/${stem}.mdl`,
    extent: Math.max(...size),
    bounds: [...size.map((side) => -side / 2), ...size.map((side) => side / 2)],
    size: height / 2,
    rotation: [0, 0, 0],
    materials: { [`materials/${stem}.json`]: { values: {}, file: readLook(plainPass(color)) } },
    place: { ...MAKER_DEFAULT_PLACE, origin: [0, y, 0] },
  }))
  layers.push(
    {
      ...layer(19, 'Light'),
      kind: 'light',
      shape: 'point',
      color: '1 0.95 0.85',
      intensity: 8,
      radius: 12,
      depth: 0,
      place: { ...MAKER_DEFAULT_PLACE, origin: [1.5, 3, 2] },
    },
    {
      ...layer(20, 'Camera'),
      kind: 'camera',
      fov: MAKER_CAMERA_FOV,
      zoom: 1,
      order: 'random',
      paths: [
        {
          id: 21,
          name: 'Slow turn',
          timing: { ...MAKER_PATH_TIMING, length: 360, mode: 'mirror' },
          tracks: {
            'eye.0': [
              { frame: 0, value: 3 },
              { frame: 360, value: -3 },
            ],
            'eye.1': [{ frame: 0, value: 1.6 }],
            'eye.2': [{ frame: 0, value: 3.6 }],
            'center.0': [{ frame: 0, value: 0 }],
            'center.1': [{ frame: 0, value: 0.4 }],
            'center.2': [{ frame: 0, value: 0 }],
          },
        },
      ],
      place: {
        ...MAKER_DEFAULT_PLACE,
        origin: [3, 1.6, 3.6],
        rotation: viewRotation({ eye: [3, 1.6, 3.6], center: [0, 0.4, 0], up: [0, 1, 0] }),
      },
    },
  )
  return {
    document: {
      version: 1,
      title,
      width,
      height,
      space: MAKER_DEFAULT_VIEW,
      layers,
      properties: [],
      scene: { values: { clearcolor: '0.12 0.13 0.17' } },
    },
    files: solids.flatMap(({ stem, size, color }) => [
      {
        path: `models/${stem}.mdl`,
        data: writeMdl({ meshes: [box(`materials/${stem}.json`, [...size])] }),
      },
      { path: `materials/${stem}.json`, data: makerJson({ passes: [plainPass(color)] }) },
    ]),
  }
}
