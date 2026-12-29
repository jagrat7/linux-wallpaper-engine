import type { MakerUserProperty } from '@wallpaperx/contracts/maker'
import { describe, expect, it } from 'vite-plus/test'
import { projectSettings } from './maker-properties'
import { parseProjectProperties, type PropertyContext } from './wallpaper-properties'

// What Create writes must be what the library, and Wallpaper Engine 2.9, read back

const setting = (
  type: MakerUserProperty['type'],
  rest: Partial<MakerUserProperty> = {},
): MakerUserProperty => ({ name: type, type, text: type, value: '', ...rest })

const readBack = (properties: MakerUserProperty[], context?: PropertyContext) =>
  parseProjectProperties({ general: projectSettings(properties) }, context)

describe('projectSettings', () => {
  it('writes each type with the fields Wallpaper Engine’s editor gives it', () => {
    const { properties, localization } = projectSettings([
      setting('bool', { value: '1' }),
      setting('slider', { value: '3', min: 1, max: 5, step: 1 }),
      setting('color', { value: '1 0 0', condition: ' bool.value == true ' }),
      setting('text', { text: '**Hi**', alert: 'info' }),
      setting('image', { image: 'assets/logo.png', fit: true, url: 'https://example.com' }),
      setting('divider', { divider: 'wave', hue: 0.2 }),
      setting('groupend', { condition: 'bool.value' }),
      setting('usershortcut', { value: '{"type":"cmd","path":"ls"}' }),
      setting('directory', { fileType: 'video', fetchAll: true }),
    ])
    expect(localization).toBeUndefined()
    expect(properties).toEqual({
      bool: { index: 0, order: 100, type: 'bool', text: 'bool', value: true },
      slider: {
        index: 1,
        order: 101,
        type: 'slider',
        text: 'slider',
        value: 3,
        min: 1,
        max: 5,
        step: 1,
      },
      color: {
        index: 2,
        order: 102,
        type: 'color',
        text: 'color',
        value: '1 0 0',
        condition: 'bool.value == true',
      },
      text: { index: 3, order: 103, type: 'text', text: '**Hi**', value: '', alerttype: 'info' },
      image: {
        index: 4,
        order: 104,
        type: 'image',
        value: '',
        image: 'assets/logo.png',
        alignment: 'fit',
        url: 'https://example.com',
      },
      divider: { index: 5, order: 105, type: 'divider', value: '', style: 'wave', hue: 0.2 },
      groupend: { index: 6, order: 106, type: 'groupend' },
      usershortcut: { index: 7, order: 107, type: 'usershortcut', text: 'usershortcut', value: '' },
      directory: {
        index: 8,
        order: 108,
        type: 'directory',
        text: 'directory',
        value: '',
        fileType: 'video',
        mode: 'fetchall',
      },
    })
  })

  it.each([
    [1, undefined],
    [0.1, 2],
    [0.01, 3],
    [0.001, 4],
  ])('writes a slider in steps of %s with a precision of %s', (step, precision) => {
    const { properties } = projectSettings([setting('slider', { value: '0', step })])
    expect(properties.slider).toMatchObject({ step })
    expect(properties.slider).toHaveProperty('type')
    expect(Reflect.get(properties.slider, 'precision')).toBe(precision)
  })

  it('files translations under tokens the library reads in the user’s language', () => {
    const properties = [
      setting('slider', { name: 'speed', text: 'Speed', translations: { 'de-de': 'Tempo' } }),
      setting('combo', {
        name: 'style',
        text: 'Style',
        phrase: 'ui_editor_properties_style',
        value: 'a b',
        options: [
          { label: 'Round', value: 'a b', translations: { 'de-de': 'Rund', 'fr-fr': 'Rond' } },
          { label: 'Square', value: '2' },
        ],
      }),
    ]
    expect(projectSettings(properties)).toMatchObject({
      properties: {
        speed: { text: 'user_speed' },
        style: {
          text: 'ui_editor_properties_style',
          options: [{ label: 'user_style_a_b' }, { label: 'Square' }],
        },
      },
      localization: {
        'en-us': { user_speed: 'Speed', user_style_a_b: 'Round' },
        'de-de': { user_speed: 'Tempo', user_style_a_b: 'Rund' },
        'fr-fr': { user_style_a_b: 'Rond' },
      },
    })
    const read = (language: PropertyContext['language']) =>
      readBack(properties, { language, words: { ui_editor_properties_style: 'Stil' } }).flatMap(
        ({ text, options }) => [text, ...(options ?? []).map(({ label }) => label)],
      )
    expect(read('de-de')).toEqual(['Tempo', 'Stil', 'Rund', 'Square'])
    expect(read('fr-fr')).toEqual(['Speed', 'Stil', 'Rond', 'Square'])
    expect(read('en-us')).toEqual(['Speed', 'Stil', 'Round', 'Square'])
  })
})
