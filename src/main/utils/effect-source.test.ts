import { describe, expect, it } from 'vite-plus/test'
import { readEffect, type EffectReader } from './effect-source'

const FILES: Record<string, string> = {
  'effects/glow/effect.json': JSON.stringify({
    name: 'ui_glow',
    group: 'enhance',
    passes: [
      { material: 'materials/effects/glow.json' },
      { command: 'copy', source: '_rt_a', target: '_rt_b' },
      { material: 'materials/effects/glow_mix.json' },
    ],
    dependencies: ['materials/effects/glow.json'],
  }),
  // Shipped materials have trailing commas, which JSON itself does not take
  'materials/effects/glow.json': `{"passes":[{"shader":"effects/glow","combos":{"SOFT":1},}]}`,
  'materials/effects/glow_mix.json': JSON.stringify({
    passes: [{ shader: 'effects/mix', textures: [null, 'util/white'] }],
  }),
  'shaders/effects/glow.vert': `
uniform float u_Speed; // {"material":"speed","label":"Speed","default":1,"range":[0,2]}
void main() { gl_Position = vec4(u_Speed); }`,
  'shaders/effects/glow.frag': `
// [COMBO] {"material":"Soft edges","combo":"SOFT","type":"options","default":0}
// [COMBO] {"material":"Style","combo":"STYLE","type":"options","default":2,"options":{"ui_flat":0,"Round":2}}
// [COMBO_OFF] {"material":"Unfinished","combo":"UNFINISHED","default":0}
#include "shared.h"
uniform sampler2D g_Texture0; // {"hidden":true}
uniform sampler2D g_Texture1; // {"label":"Mask","mode":"opacitymask","combo":"MASK"}
uniform sampler2D g_Texture2; // {"label":"Surface","format":"normalmap"}
uniform vec3 u_Color; // {"material":"color","label":"Color","type":"color","default":"1 0 0"}
uniform vec3 u_Move; // {"material":"move","label":"Move","default":"0 1 0"}
uniform float u_Edge; // {"material":"edge","label":"Edge","default":0.5,"range":[0,1]}
uniform float u_Half; // {"material":"half","label":
void main() {
#if SOFT
  gl_FragColor = vec4(u_Edge);
#endif
}`,
  'shaders/shared.h': `
#if STYLE == 2
uniform int u_Count; // {"material":"count","label":"Count","int":true,"default":3,"range":[1,8]}
#endif`,
  'shaders/effects/mix.vert': 'void main() {}',
  'shaders/effects/mix.frag': `
uniform float u_Speed; // {"material":"speed","label":"Speed","default":1,"range":[0,2]}
void main() {}`,
}

const read: EffectReader = (path) => FILES[path] ?? null
const effect = (files: Record<string, string> = {}) =>
  readEffect('glow', (path) => files[path] ?? read(path), { ui_glow: 'Glow', ui_flat: 'Flat' })
const setting = (key: string, files?: Record<string, string>) =>
  effect(files).properties.find((property) => property.key === key)

describe('readEffect', () => {
  it('names the effect and counts only the passes that draw a material', () => {
    expect(effect()).toMatchObject({
      id: 'glow',
      name: 'Glow',
      group: 'enhance',
      passes: [{}, { textures: [null, 'util/white'] }],
      dependencies: ['materials/effects/glow.json'],
    })
  })

  it('offers what the shaders declare, in the passes that declare it', () => {
    expect(setting('speed')).toMatchObject({
      control: 'slider',
      max: 2,
      step: 0.01,
      passes: [0, 1],
    })
    expect(setting('color')).toMatchObject({ control: 'color', default: '1 0 0' })
    expect(setting('move')).toMatchObject({ control: 'vector', size: 3, default: '0 1 0' })
    expect(setting('STYLE')).toMatchObject({
      control: 'combo',
      default: 2,
      options: [
        { label: 'Flat', value: 0 },
        { label: 'Round', value: 2 },
      ],
    })
    expect(setting('UNFINISHED')).toBeUndefined()
  })

  it('takes a combo’s default from the material over the shader’s', () => {
    expect(setting('SOFT')).toMatchObject({ control: 'bool', default: true })
  })

  it('shows a setting only where its uniform is read, or declared in an include', () => {
    expect(setting('edge')?.when).toEqual([{ key: 'SOFT', value: 0, negate: true }])
    expect(setting('count')).toMatchObject({
      control: 'slider',
      step: 1,
      when: [{ key: 'STYLE', value: 2 }],
    })
  })

  it('tells a mask to paint from a normal map to pick, and leaves hidden slots out', () => {
    expect(setting('texture_0')).toBeUndefined()
    expect(setting('texture_1')).toMatchObject({ slot: 1, combo: 'MASK', paint: 'mask' })
    expect(setting('texture_2')).toMatchObject({ slot: 2, normal: true })
  })

  it('leaves out a setting that is half typed, and says what is missing or unreadable', () => {
    expect(setting('half')).toBeUndefined()
    expect(() => readEffect('none', read)).toThrow('effects/none/effect.json is missing')
    expect(() => effect({ 'materials/effects/glow.json': '{' })).toThrow(
      'materials/effects/glow.json is not valid JSON',
    )
  })
})
