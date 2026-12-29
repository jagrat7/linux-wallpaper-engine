import { MakerDocument, type MakerLayer } from '@wallpaperx/contracts/maker'
import { Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'
import {
  boundProperties,
  isLayerShown,
  removeUserProperty,
  showLayerWhen,
  toggleCaptionInput,
} from './maker'
import {
  addChoice,
  addSetting,
  conditionChoices,
  pasteTranslations,
  removeChoice,
  renameSetting,
  settingKey,
  SETTING_KINDS,
  translateSetting,
  translationsJson,
} from './maker-user-settings'
import { settingTexts } from '@wallpaperx/maker-settings'

const caption: MakerLayer = {
  kind: 'text',
  id: 17,
  name: 'Caption',
  visible: true,
  origin: [0, 0],
  text: 'Hi',
  font: 'fonts/RobotoMono-Regular.ttf',
  pointSize: 12,
  color: '1 1 1',
}
const empty: MakerDocument = {
  version: 1,
  title: 'Test',
  width: 100,
  height: 100,
  layers: [caption],
  properties: [],
}
const add = (document: MakerDocument, type: Parameters<typeof addSetting>[1], after?: string) =>
  addSetting(document, type, after).document
const names = (document: MakerDocument) => document.properties.map(({ name }) => name)

describe('the settings of a project', () => {
  it('adds every kind as one that can be saved, each with a key of its own', () => {
    const document = SETTING_KINDS.reduce((next, { type }) => add(add(next, type), type), empty)
    expect(new Set(names(document)).size).toBe(SETTING_KINDS.length * 2)
    expect(Schema.is(MakerDocument)(document)).toBe(true)
  })

  it('keeps those added on their own while nothing follows them, and removes them when asked', () => {
    let document = add(add(empty, 'bool'), 'title', 'checkbox')
    document = toggleCaptionInput(document, 17)
    expect(names(document)).toEqual(['checkbox', 'title', 'caption'])
    // The caption's own goes with its toggle
    document = toggleCaptionInput(document, 17)
    expect(names(document)).toEqual(['checkbox', 'title'])
    expect(names(removeUserProperty(document, 'checkbox'))).toEqual(['title'])
  })

  it('shows a layer while a checkbox is on', () => {
    const document = showLayerWhen(add(empty, 'bool'), 17, { checkbox: 'checkbox' })
    expect(isLayerShown(document, document.layers[0])).toBe(true)
    const off = { ...document, properties: [{ ...document.properties[0], value: '0' }] }
    expect(isLayerShown(off, off.layers[0])).toBe(false)
    // So it can start off, unlike a setting a value follows
    expect(boundProperties(document)).toEqual(new Set())
    expect(boundProperties(toggleCaptionInput(document, 17))).toEqual(new Set(['caption']))
  })

  it.each([
    ['Show Clock', 'showclock'],
    ['24h format', '_24hformat'],
    ['颜色', 'newproperty'],
  ])('makes the key of %s as Wallpaper Engine does', (text, key) => {
    expect(settingKey(text)).toBe(key)
  })

  it('renames a key in what follows it and in the conditions that ask for it', () => {
    let document = showLayerWhen(add(add(empty, 'bool'), 'title'), 17, { checkbox: 'checkbox' })
    document = {
      ...document,
      properties: document.properties.map((property) =>
        property.name === 'title'
          ? { ...property, condition: 'checkbox.value && mycheckbox.value == "checkbox"' }
          : property,
      ),
    }
    const renamed = renameSetting(document, 'checkbox', 'Show Clock')
    expect(names(renamed)).toEqual(['showclock', 'title'])
    expect(renamed.layers[0].bindings?.visible).toBe('showclock')
    expect(renamed.properties[1].condition).toBe(
      'showclock.value && mycheckbox.value == "checkbox"',
    )
    expect(names(renameSetting(renamed, 'showclock', 'schemecolor'))[0]).toBe('schemecolor_2')
    expect(names(renameSetting(renamed, 'showclock', 'title'))).toEqual(['title_2', 'title'])
  })

  it('renames a key in the script options that follow it', () => {
    const follows = { text: { on: 'checkbox', other: 'title' } }
    const layers = [{ ...caption, scripts: { text: 'x' }, scriptBindings: follows }]
    const renamed = renameSetting({ ...add(empty, 'bool'), layers }, 'checkbox', 'clock')
    expect(renamed.layers[0]).toHaveProperty('scriptBindings', {
      text: { on: 'clock', other: 'title' },
    })
  })

  it('edits a dropdown’s choices, which conditions can ask for', () => {
    const [combo] = add(empty, 'combo').properties
    const three = addChoice(combo)
    expect(three.options?.map(({ value }) => value)).toEqual(['1', '2', '3'])
    expect(removeChoice(three, '1')).toMatchObject({ value: '2' })
    const document = add({ ...empty, properties: [three] }, 'bool')
    expect(conditionChoices(document, 'checkbox').map(({ value }) => value)).toEqual([
      'dropdown.value == "1"',
      'dropdown.value == "2"',
      'dropdown.value == "3"',
    ])
    expect(conditionChoices(document, 'dropdown')[0].value).toBe('checkbox.value == true')
  })
})

describe('translations', () => {
  const document = add(add(empty, 'combo'), 'title')

  it('go out for a translator and come back', () => {
    const copied = JSON.parse(translationsJson(document))
    expect(copied['en-us']).toEqual({
      user_dropdown: 'Dropdown',
      user_dropdown_1: 'First',
      user_dropdown_2: 'Second',
      user_title: 'Title',
    })
    expect(copied['ja-jp'].user_title).toBe('')
    copied['ja-jp'].user_title = '題名'
    copied['de-de'].user_dropdown_1 = 'Erste'
    const pasted = pasteTranslations(document, JSON.stringify(copied))
    expect(pasted?.properties[1].translations).toEqual({ 'ja-jp': '題名' })
    expect(pasted?.properties[0].options?.[0].translations).toEqual({ 'de-de': 'Erste' })
    // Nothing else changed
    expect(pasted?.properties[0].translations).toBeUndefined()
  })

  it.each(['', 'hello', '[]', '{}', '{"de-de":{"user_other":"x"}}', '{"de-de":{"user_title":3}}'])(
    'takes nothing from a clipboard that holds %s',
    (text) => expect(pasteTranslations(document, text)).toBeNull(),
  )

  it('go again when emptied', () => {
    const [entry] = settingTexts(document.properties)
    const translated = translateSetting(document, entry, 'de-de', 'Auswahl')
    const [again] = settingTexts(translated.properties)
    expect(again.translations).toEqual({ 'de-de': 'Auswahl' })
    expect(translateSetting(translated, again, 'de-de', '').properties[0].translations).toBe(
      undefined,
    )
  })
})
