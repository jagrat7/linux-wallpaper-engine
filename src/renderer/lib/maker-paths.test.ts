import { describe, expect, it } from 'vite-plus/test'
import type { MakerDocument, MakerLayer, MakerPath } from '@wallpaperx/contracts/maker'
import { DEFAULT_TIMING } from '@wallpaperx/contracts/maker-animation'
import { bindDocument, buildProject } from '../../main/utils/maker-project'
import { removeLayer } from './maker'
import { pasteTransform } from './maker-layers'
import {
  animateProgress,
  appendPoint,
  removePoint,
  reversePath,
  setFollower,
  stopProgress,
} from './maker-paths'

const base = { visible: true, origin: [0, 0] as [number, number] }
const path = {
  ...base,
  id: 1,
  kind: 'path',
  name: 'Path',
  origin: [100, 100],
  closed: false,
  quality: 1,
  points: [
    { id: 1, mode: 'Corner', position: [0, 0] },
    { id: 2, mode: 'Corner', position: [200, 0] },
  ],
} satisfies MakerLayer
const follow = { source: 1, progress: 0, align: false }
const solid = {
  ...base,
  id: 3,
  kind: 'solid',
  name: 'Solid',
  size: [10, 10],
  color: '1 1 1',
} satisfies MakerLayer
const scene = (...layers: MakerLayer[]): MakerDocument => ({
  version: 1,
  title: 'Paths',
  width: 1920,
  height: 1080,
  layers: [path, ...layers],
  properties: [],
})
const timing = { ...DEFAULT_TIMING, length: 100 }

describe('a layer that follows a path', () => {
  const group = {
    ...base,
    id: 2,
    kind: 'group',
    name: 'Group',
    origin: [960, 540],
    follow,
  } as const
  const member = { ...solid, parent: 2, origin: [1000, 540] as [number, number] }

  it.each([
    ['let go', (document: MakerDocument) => setFollower(document, 2)],
    ['its path removed', (document: MakerDocument) => removeLayer(document, 1)],
  ])('keeps a group and the layers in it where they are: %s', (_, detach) => {
    const layers = detach(scene(member as MakerLayer, group as unknown as MakerLayer)).layers
    expect(layers.find(({ id }) => id === 2)).toMatchObject({
      origin: [100, 100],
      follow: undefined,
    })
    expect(layers.find(({ id }) => id === 3)?.origin).toEqual([140, 100])
  })

  it('stays at the start of a reversed animation once that is removed', () => {
    const reversed = animateProgress({ ...solid, follow }, 'pathprogress', timing, true, true)
    if (reversed.kind !== 'solid') throw new Error('Not a solid')
    expect(stopProgress(reversed, 'pathprogress').follow?.progress).toBe(1)
  })

  it('keeps the events that fit and the linked clocks when its animation is replaced', () => {
    const event = (frame: number) => ({ name: 'turn', frame })
    const before = {
      ...solid,
      follow,
      animations: {
        pathprogress: { timing, events: [event(30), event(90)] },
        alpha: { timing, parent: 'pathprogress' },
        color: { timing },
      },
    } satisfies MakerLayer
    const next = { ...timing, length: 60 }
    const after = animateProgress(before, 'pathprogress', next, false, true)
    expect('animations' in after && after.animations).toEqual({
      pathprogress: { timing: next, events: [event(30)] },
      alpha: { timing: next, parent: 'pathprogress', events: undefined },
      color: { timing },
    })
  })

  it.each([
    ['pathprogress', 'pathprogress'],
    ['pathprogress', 'alpha'],
    ['pathdeformprogress', 'pathdeformprogress'],
    ['pathdeformprogress', 'alpha'],
  ] as const)(
    'cuts keys linked to a shorter %s off where it ends, with %s leading',
    (path, root) => {
      const parent = (property: string) => (property === root ? {} : { parent: root })
      const fade = [
        { frame: 0, value: 0, linear: true },
        { frame: 80, value: 1, linear: true },
        { frame: 100, value: 0, linear: true },
      ]
      const after = animateProgress(
        {
          ...solid,
          ...(path === 'pathprogress'
            ? { follow }
            : { bend: { source: 1, mode: 'fixed' as const, progress: 0 } }),
          tracks: { 'alpha.0': fade, 'color.0': fade },
          animations: {
            [path]: { timing, ...parent(path) },
            alpha: { timing, ...parent('alpha') },
            color: { timing },
          },
        },
        path,
        { ...timing, length: 60 },
        false,
        true,
      )
      expect('tracks' in after && after.tracks).toEqual({
        [`${path}.0`]: [
          { frame: 0, value: 0, linear: true },
          { frame: 60, value: 1, linear: true },
        ],
        'alpha.0': [fade[0], { frame: 60, value: 0.75, linear: true }],
        'color.0': fade,
      })
    },
  )

  it('links the baked position to the clocks its progress was linked to', () => {
    const keys = [
      { frame: 0, value: 0 },
      { frame: 100, value: 1 },
    ]
    const linked = (parent: 'alpha' | 'pathprogress', child: 'alpha' | 'pathprogress') =>
      JSON.parse(
        String(
          buildProject(
            scene({
              ...solid,
              follow,
              tracks: { 'pathprogress.0': keys, 'alpha.0': keys },
              animations: { [parent]: { timing }, [child]: { timing, parent } },
            }),
          ).files.find(({ path }) => path === 'scene.json')?.data,
        ),
      ).objects.find(({ id }: { id: number }) => id === 3)
    const child = linked('pathprogress', 'alpha')
    expect(child.alpha.animation.options.parent).toEqual({ key: 'origin' })
    expect(child.origin.animation.options.children).toEqual([{ key: 'alpha' }])
    const parent = linked('alpha', 'pathprogress')
    expect(parent.origin.animation.options.parent).toEqual({ key: 'alpha' })
    expect(parent.alpha.animation.options.children).toEqual([{ key: 'origin' }])
  })

  it('moves in the running preview when its path is reshaped', () => {
    const before = scene({ ...solid, follow })
    const moved = { ...path, points: [{ ...path.points[0], position: [50, 0] }, path.points[1]] }
    const after = { ...before, layers: [moved as MakerLayer, before.layers[1]] }
    expect(bindDocument(after).shape).toBe(bindDocument(before).shape)
    expect(bindDocument(after).values).not.toBe(bindDocument(before).values)
  })
})

it('pastes the size of one path onto another', () => {
  const wide = { ...path, id: 9, scale: [2, 3] as [number, number] }
  expect(pasteTransform(scene(wide), path, wide).layers[0]).toMatchObject({ scale: [2, 3] })
})

describe('a path whose points have keys', () => {
  const at = (value: number) => [{ frame: 0, value }]
  const animated: MakerPath = {
    ...path,
    points: [
      { id: 1, mode: 'Independent', position: [0, 0], incoming: [-10, 0], outgoing: [30, 5] },
      ...path.points.slice(1),
      { id: 3, mode: 'Corner', position: [300, 0] },
    ],
    tracks: { 'point3_position.0': at(1), 'point1_outgoing.0': at(2), 'point2_position.0': at(3) },
    animations: {
      point3_position: { timing, events: [{ name: 'turn', frame: 5 }] },
      point1_outgoing: { timing, parent: 'point3_position' },
      point2_position: { timing, parent: 'point3_position' },
    },
  }

  it('loses the keys of a removed point, so the next one starts without them', () => {
    const shorter = removePoint(animated, 2)
    const again = appendPoint(shorter, [400, 0])
    expect(again.points.at(-1)?.id).toBe(3)
    expect(Object.keys(again.tracks ?? {})).toEqual(['point1_outgoing.0', 'point2_position.0'])
    // The clock the others shared stays, led by one of them
    expect(again.animations).toEqual({
      point1_outgoing: { timing, parent: undefined, events: [{ name: 'turn', frame: 5 }] },
      point2_position: { timing, parent: 'point1_outgoing' },
    })
  })

  it('swaps keyed handles along with the others when reversed', () => {
    const back = reversePath(animated)
    expect(back.points.at(-1)).toMatchObject({ incoming: [30, 5], outgoing: [-10, 0] })
    expect(back.tracks).toHaveProperty(['point1_incoming.0'])
    expect(reversePath(back)).toEqual(animated)
  })
})

it('leaves a bent layer where it was for a renderer that cannot bend it', () => {
  const bend = { source: 1, mode: 'fixed', progress: 0.5 } as const
  const document = scene({ ...solid, origin: [500, 80], bend })
  const saved = (format: 'linux' | 'paths') => {
    const file = buildProject(document, undefined, format).files.find(
      ({ path }) => path === 'scene.json',
    )
    return JSON.parse(String(file?.data)).objects[1]
  }
  expect(saved('linux').origin).toBe('500.00000 1000.00000 0.00000')
  expect(saved('linux')).not.toHaveProperty('pathdeform')
  expect(saved('paths')).toMatchObject({ pathdeform: true, origin: '0.00000 0.00000 0.00000' })
})
