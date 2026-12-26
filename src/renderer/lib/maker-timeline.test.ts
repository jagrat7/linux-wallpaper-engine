import { it, expect } from 'vite-plus/test'
import type { MakerDocument } from '@wallpaperx/contracts/maker'
import { DEFAULT_TIMING, sampleKeys } from '@wallpaperx/contracts/maker-animation'
import { channels, editKeys, lastKey, playbackFrame } from './maker-timeline'

const scene: MakerDocument = {
  version: 1,
  title: 'Test',
  width: 100,
  height: 100,
  properties: [],
  layers: [
    {
      kind: 'image',
      id: 17,
      name: 'Picture',
      visible: true,
      origin: [50, 50],
      scale: [1, 1],
      size: [100, 100],
      effects: [{ id: 18, effect: 'waterripple', visible: true, values: {} }],
    },
  ],
}

it('adds a starting pose and edits sorted keys without changing earlier history', () => {
  const y = channels(scene.layers[0])[1]
  const end = editKeys(scene, 17, y, 60, { frame: 60, value: 90 })
  const moved = editKeys(end, 17, y, 60, { frame: 40, value: 80 })
  const mid = editKeys(moved, 17, y, 20, { frame: 20, value: 10 })
  expect(channels(mid.layers[0])[1].keys.map((k) => k.frame)).toEqual([0, 20, 40])
  expect(lastKey(end)).toBe(60)
  expect(y.keys).toEqual([])
  expect(lastKey(editKeys(mid, 17, y, 40))).toBe(20)
})

it('keeps effect channels on the instance', () => {
  const strength = channels(scene.layers[0]).find((c) => c.field === 'ripplestrength.0')!
  const changed = editKeys(scene, 17, strength, 0, { frame: 0, value: 0.5 })
  expect(changed.layers[0]).toMatchObject({
    effects: [{ tracks: { 'ripplestrength.0': [{ frame: 0, value: 0.5 }] } }],
  })
})

it('holds endpoints and applies the renderer’s horizontal handles', () => {
  const keys = [
    { frame: 10, value: 1, outgoing: 0.75 },
    { frame: 30, value: 3 },
  ]
  expect(sampleKeys(keys, 0, 0)).toBe(1)
  expect(sampleKeys(keys, 20, 0)).toBeLessThan(2)
  expect(sampleKeys(keys, 60, 0)).toBe(3)
  expect(playbackFrame(75, DEFAULT_TIMING)).toBe(15)
  expect(playbackFrame(75, { ...DEFAULT_TIMING, mode: 'mirror' })).toBe(45)
  expect(playbackFrame(75, { ...DEFAULT_TIMING, mode: 'single' })).toBe(60)
})
