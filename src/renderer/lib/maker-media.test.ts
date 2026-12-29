import { MakerDocument, findMakerEffect, type MakerLayer } from '@wallpaperx/contracts/maker'
import { Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'
import { addTextLayer, setEffectValue } from './maker'
import { pasteEffects } from './maker-layers'
import {
  addAlbumCover,
  fontOptions,
  importFont,
  setTextureSource,
  soundFiles,
  soundMode,
  sourceOptions,
  sourceValue,
  withSoundFiles,
  withSoundMode,
  type SoundLayer,
} from './maker-media'

const picture: MakerLayer = {
  kind: 'image',
  id: 17,
  name: 'Sky',
  visible: true,
  origin: [0, 0],
  texture: 'sky',
  size: [10, 10],
  scale: [1, 1],
  effects: [{ id: 18, effect: 'blend', visible: true, values: {} }],
}
const start: MakerDocument = {
  version: 1,
  title: 'Test',
  width: 100,
  height: 100,
  layers: [picture],
  properties: [],
}
const sound: SoundLayer = {
  kind: 'sound',
  id: 20,
  name: 'Birds',
  visible: true,
  origin: [0, 0],
  sound: 'sounds/a.ogg',
  loop: true,
  volume: 1,
}

describe('what a picture shows', () => {
  it('can be a setting of its own, which goes with it', () => {
    const bound = setTextureSource(start, { layerId: 17 }, 'new')
    expect(bound.properties).toEqual([
      { name: 'picture', text: 'Sky', type: 'scenetexture', value: '' },
    ])
    expect(sourceValue(bound.layers[0].bindings?.texture)).toBe('picture')
    expect(sourceOptions(bound).map(({ value }) => value)).toContain('picture')
    expect(setTextureSource(bound, { layerId: 17 }, undefined).properties).toEqual([])
    expect(setTextureSource(bound, { layerId: 17 }, '$mediaThumbnail').properties).toEqual([])
  })

  it('can be an effect’s slot, which keeps the album cover when it is pasted', () => {
    const slot = { layerId: 17, effect: { id: 18, key: 'texture_1' } }
    const bound = setTextureSource(start, slot, '$mediaPreviousThumbnail')
    const [layer] = bound.layers
    if (layer.kind !== 'image') throw new Error('expected a picture')
    const binding = { name: '$mediaPreviousThumbnail', type: 'system' }
    expect(layer.effects[0].bindings).toEqual({ texture_1: binding })
    const pasted = pasteEffects(bound, 17, layer.effects).layers[0]
    if (pasted.kind !== 'image') throw new Error('expected a picture')
    expect(pasted.effects[1].bindings).toEqual({ texture_1: binding })
  })

  it('comes ready made for the album cover and the song', () => {
    const document = addTextLayer(addAlbumCover(start), 'song')
    expect(document.layers[1]).toMatchObject({
      kind: 'solid',
      bindings: { texture: { name: '$mediaThumbnail', type: 'system' } },
    })
    expect(document.layers[2]).toMatchObject({ kind: 'text', name: 'Song' })
    expect(Schema.is(MakerDocument)(document)).toBe(true)
  })
})

it('offers a font imported for one caption to the others', () => {
  const added = addTextLayer(start)
  const document = importFont(added, added.layers[1].id, 'fonts/My_Font-Bold.otf')
  expect(document.layers[1]).toMatchObject({ font: 'fonts/My_Font-Bold.otf' })
  expect(fontOptions(document, 'fonts/Lazer84.ttf').at(-1)).toEqual({
    label: 'My Font Bold',
    value: 'fonts/My_Font-Bold.otf',
  })
})

it('keeps the picture a slot came with out of the setting that replaces it', () => {
  const property = findMakerEffect('blend')?.properties.find(({ key }) => key === 'texture_1')
  const bound = setTextureSource(
    start,
    { layerId: 17, effect: { id: 18, key: 'texture_1' } },
    'new',
  )
  const [layer] = bound.layers
  if (layer.kind !== 'image' || !property) throw new Error('expected a blended picture')
  const next = setEffectValue(bound, 17, layer.effects[0], property, 'sea')
  expect(next.layers[0]).toMatchObject({ effects: [{ values: { texture_1: 'sea' } }] })
  expect(next.properties[0].value).toBe('')
})

describe('sounds', () => {
  it('keep at least one file', () => {
    const two = withSoundFiles(sound, [...soundFiles(sound), 'sounds/b.ogg'])
    expect(soundFiles(two)).toEqual(['sounds/a.ogg', 'sounds/b.ogg'])
    expect(soundFiles(withSoundFiles(two, ['sounds/b.ogg']))).toEqual(['sounds/b.ogg'])
    expect(soundFiles(withSoundFiles(two, []))).toEqual(['sounds/a.ogg'])
  })

  it.each(['loop', 'random', 'single'] as const)('play as %s', (mode) => {
    expect(soundMode(withSoundMode(sound, mode))).toBe(mode)
    expect(soundMode(withSoundMode(withSoundMode(sound, 'random'), mode))).toBe(mode)
  })
})
