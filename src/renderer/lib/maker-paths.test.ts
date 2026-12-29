import { describe, expect, it } from 'vite-plus/test'
import type { MakerDocument, MakerLayer } from '@wallpaperx/contracts/maker'
import { DEFAULT_TIMING } from '@wallpaperx/contracts/maker-animation'
import { bindDocument, buildProject } from '../../main/utils/maker-project'
import { removeLayer } from './maker'
import { pasteTransform } from './maker-layers'
import { animateFollower, setFollower, stopFollower } from './maker-paths'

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
    const reversed = animateFollower({ ...solid, follow }, timing, true, true)
    if (reversed.kind !== 'solid') throw new Error('Not a solid')
    expect(stopFollower(reversed).follow?.progress).toBe(1)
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
    const after = animateFollower(before, next, false, true)
    expect('animations' in after && after.animations).toEqual({
      pathprogress: { timing: next, events: [event(30)] },
      alpha: { timing: next, parent: 'pathprogress', events: undefined },
      color: { timing },
    })
  })

  it.each(['pathprogress', 'alpha'])(
    'cuts linked keys off where a shorter animation ends, with %s leading',
    (root) => {
      const parent = (property: string) => (property === root ? {} : { parent: root })
      const fade = [
        { frame: 0, value: 0, linear: true },
        { frame: 80, value: 1, linear: true },
        { frame: 100, value: 0, linear: true },
      ]
      const after = animateFollower(
        {
          ...solid,
          follow,
          tracks: { 'alpha.0': fade, 'color.0': fade },
          animations: {
            pathprogress: { timing, ...parent('pathprogress') },
            alpha: { timing, ...parent('alpha') },
            color: { timing },
          },
        },
        { ...timing, length: 60 },
        false,
        true,
      )
      expect('tracks' in after && after.tracks).toEqual({
        'pathprogress.0': [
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
