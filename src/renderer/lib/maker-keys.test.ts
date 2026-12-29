import { describe, expect, it } from 'vite-plus/test'
import type { MakerDocument, MakerLayer } from '@wallpaperx/contracts/maker'
import { DEFAULT_TIMING, type MakerKey } from '@wallpaperx/contracts/maker-animation'
import { MAKER_DEFAULT_VIEW } from '@wallpaperx/contracts/maker-space'
import { buildProject } from '../../main/utils/maker-project'
import { allowedShift, changePicked, movePicked, removePicked } from './maker-keys'
import { changeShared, lastSharedKey, shareAnimation, syncShared } from './maker-shared-animations'
import { addLightLayer, addSpriteLayer } from './maker'
import { addCameraLayer } from './maker-space'
import { channels, editKeys } from './maker-timeline'

const keys = (...frames: number[]): MakerKey[] => frames.map((frame) => ({ frame, value: frame }))
const solid = (id: number, tracks: Record<string, MakerKey[]>) =>
  ({
    id,
    kind: 'solid',
    name: `Solid ${id}`,
    visible: true,
    origin: [0, 0],
    size: [10, 10],
    color: '1 1 1',
    tracks,
    animations: Object.fromEntries(
      Object.keys(tracks).map((field) => [field.split('.')[0], { timing: DEFAULT_TIMING }]),
    ),
  }) satisfies MakerLayer
const scene = (...layers: MakerLayer[]): MakerDocument => ({
  version: 1,
  title: 'Keys',
  width: 640,
  height: 360,
  layers,
  properties: [],
})
const rows = (document: MakerDocument, id: number) =>
  channels(document.layers.find((layer) => layer.id === id) ?? null, true)
const row = (document: MakerDocument, id: number, field: string) => {
  const found = rows(document, id).find((channel) => channel.field === field)
  if (!found) throw new Error(`No channel ${field}`)
  return found
}
const tracks = (document: MakerDocument, id: number) => {
  const layer = document.layers.find((candidate) => candidate.id === id)
  return layer && 'tracks' in layer ? layer.tracks : undefined
}

describe('several picked keys', () => {
  const document = scene(solid(1, { 'origin.0': keys(0, 10, 20), 'alpha.0': keys(5, 58) }))
  const picked = { 'layer.origin.0': [10], 'layer.alpha.0': [58] }

  it('move together, inside their animations and short of the keys that stay', () => {
    expect(allowedShift(document, rows(document, 1), picked, 9)).toBe(2)
    expect(allowedShift(document, rows(document, 1), picked, -10)).toBe(-9)
    const moved = movePicked(document, 1, picked, 2)
    expect(tracks(moved, 1)).toEqual({
      'origin.0': [
        { frame: 0, value: 0 },
        { frame: 12, value: 10 },
        { frame: 20, value: 20 },
      ],
      'alpha.0': [
        { frame: 5, value: 5 },
        { frame: 60, value: 58 },
      ],
    })
  })

  it('change and go away together', () => {
    const straight = changePicked(document, 1, picked, (key) => ({ ...key, linear: true }))
    expect(tracks(straight, 1)?.['origin.0'][1]).toEqual({ frame: 10, value: 10, linear: true })
    expect(tracks(straight, 1)?.['alpha.0'][0]).toEqual({ frame: 5, value: 5 })
    const all = { 'layer.origin.0': [0, 10, 20], 'layer.alpha.0': [5] }
    expect(tracks(removePicked(document, 1, all), 1)).toEqual({
      'alpha.0': [{ frame: 58, value: 58 }],
    })
  })
})

describe('an animation that layers share', () => {
  const start = scene(solid(1, { 'origin.0': keys(0, 30) }), solid(2, { 'alpha.0': keys(0, 50) }))
  const one = shareAnimation(start, 1, row(start, 1, 'origin.0'), 'new')
  const both = shareAnimation(one, 2, row(one, 2, 'alpha.0'), 1)
  const options = (document: MakerDocument) => {
    const file = buildProject(document).files.find(({ path }) => path === 'scene.json')
    const { objects, globalanimations } = JSON.parse(String(file?.data))
    return {
      globalanimations,
      members: [objects[0].origin.animation, objects[1].alpha.animation],
    }
  }

  it('keeps one timing for all of them, and is saved as a global animation', () => {
    expect(lastSharedKey(both, 1)).toBe(50)
    const timing = { ...DEFAULT_TIMING, mode: 'timeofday' as const, length: 240 }
    const saved = options(changeShared(both, 1, { timing, name: 'Day' }))
    expect(saved.globalanimations).toEqual([{ id: 1, options: { ...timing, name: 'Day' } }])
    // A copy of the timing goes along, for renderers that only know clocks of a property's own
    const member = { options: timing, scope: 'global', globalanimation: 1 }
    expect(saved.members).toMatchObject([member, member])
  })

  it('can drive every kind of layer that has keys', () => {
    for (const add of [addLightLayer, addSpriteLayer, addCameraLayer]) {
      const plain = add({ ...scene(), space: MAKER_DEFAULT_VIEW })
      const [{ id }] = plain.layers
      const row0 = (document: MakerDocument) =>
        channels(document.layers[0], true, { space: true })[0]
      const keyed = editKeys(plain, id, row0(plain), 10, { frame: 10, value: 2 })
      const shared = shareAnimation(keyed, id, row0(keyed), 'new')
      expect(shared.sharedAnimations).toHaveLength(1)
      const timing = { ...DEFAULT_TIMING, length: 90 }
      const animations = { [row0(keyed).property]: { timing, shared: 1 } }
      expect(changeShared(shared, 1, { timing }).layers[0]).toMatchObject({ animations })
    }
  })

  it('follows a member whose animation is replaced', () => {
    const timing = { ...DEFAULT_TIMING, length: 90 }
    const [first, second] = both.layers
    if (first.kind !== 'solid' || second.kind !== 'solid') throw new Error('expected solids')
    const replaced = { ...first, animations: { origin: { timing, shared: 1 } } }
    const synced = syncShared({ ...both, layers: [replaced, second] }, 1)
    expect(synced.sharedAnimations?.[0].timing).toEqual(timing)
    expect(synced.layers[1]).toMatchObject({ animations: { alpha: { timing } } })
  })

  it('cuts the keys of every member off where a shorter clock ends', () => {
    const shorter = changeShared(both, 1, { timing: { ...DEFAULT_TIMING, length: 40 } })
    expect(tracks(shorter, 1)?.['origin.0']).toEqual(keys(0, 30))
    const alpha = tracks(shorter, 2)?.['alpha.0']
    expect(alpha?.map(({ frame }) => frame)).toEqual([0, 40])
    expect(alpha?.[1].value).toBeGreaterThan(30)
    expect(alpha?.[1].value).toBeLessThan(50)
  })

  it('leaves with its last member', () => {
    const left = shareAnimation(both, 2, row(both, 2, 'alpha.0'), undefined)
    expect(left.sharedAnimations).toHaveLength(1)
    const none = shareAnimation(left, 1, row(left, 1, 'origin.0'), undefined)
    expect(none.sharedAnimations).toBeUndefined()
    expect(options(none)).toMatchObject({ members: [{ options: DEFAULT_TIMING }, {}] })
    expect(options(none).members[0]).not.toHaveProperty('scope')
  })
})
