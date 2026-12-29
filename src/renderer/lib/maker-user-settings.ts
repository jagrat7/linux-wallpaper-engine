import type { MakerBinding, MakerDocument, MakerUserProperty } from '@wallpaperx/contracts/maker'
import {
  WALLPAPER_LANGUAGES,
  type WallpaperLanguage,
  type WallpaperProperty,
} from '@wallpaperx/contracts/wallpaper'
import { settingTexts, type SettingText } from '@wallpaperx/maker-settings'
import { changeUserProperty, freeName } from './maker'

// Editing the list of settings a Create project offers its users.

type SettingType = MakerUserProperty['type']

/** The settings and layout entries an author can add, and the kinds of wallpaper that take each. */
export const SETTING_KINDS: ReadonlyArray<{
  type: SettingType
  label: string
  layout?: boolean
  only?: 'scene' | 'web'
}> = [
  { type: 'bool', label: 'Checkbox' },
  { type: 'slider', label: 'Slider' },
  { type: 'combo', label: 'Dropdown' },
  { type: 'color', label: 'Color' },
  { type: 'textinput', label: 'Text box' },
  { type: 'scenetexture', label: 'Picture or video', only: 'scene' },
  { type: 'usershortcut', label: 'Shortcut', only: 'scene' },
  { type: 'file', label: 'File', only: 'web' },
  { type: 'directory', label: 'Folder', only: 'web' },
  { type: 'group', label: 'Group', layout: true },
  { type: 'groupend', label: 'Group end', layout: true },
  { type: 'title', label: 'Title', layout: true },
  { type: 'text', label: 'Description', layout: true },
  { type: 'image', label: 'Image', layout: true },
  { type: 'divider', label: 'Divider', layout: true },
]

export const settingLabel = (type: SettingType): string =>
  SETTING_KINDS.find((kind) => kind.type === type)?.label ?? type

// What a new entry starts as, as in Wallpaper Engine's editor
const DEFAULTS: Partial<Record<SettingType, Partial<MakerUserProperty>>> = {
  bool: { value: '1' },
  slider: { value: '1', min: 0, max: 1, step: 0.1 },
  combo: {
    value: '1',
    options: [
      { label: 'First', value: '1' },
      { label: 'Second', value: '2' },
    ],
  },
  color: { value: '1 0 0' },
  text: { text: 'Explain your settings here' },
  image: { text: '' },
  divider: { text: '', divider: 'fade' },
  groupend: { text: '' },
}

/** A key as Wallpaper Engine makes one: lowercase letters, digits and `_`, never starting with a digit. */
export const settingKey = (text: string): string => {
  const key = text.toLowerCase().replace(/[^a-z0-9_]+/g, '')
  return key === '' ? 'newproperty' : /^\d/.test(key) ? `_${key}` : key
}

/** Adds an entry after `after`, or at the end, and tells its name. */
export function addSetting(
  document: MakerDocument,
  type: SettingType,
  after?: string,
): { document: MakerDocument; name: string } {
  const label = settingLabel(type)
  const name = freeName(document, settingKey(label))
  const property = { name, type, text: label, value: '', standalone: true, ...DEFAULTS[type] }
  const at = document.properties.findIndex((entry) => entry.name === after)
  const properties = document.properties.toSpliced(
    at === -1 ? document.properties.length : at + 1,
    0,
    property,
  )
  return { document: { ...document, properties }, name }
}

export const reorderSettings = (document: MakerDocument, names: string[]): MakerDocument => ({
  ...document,
  properties: names.flatMap(
    (name) => document.properties.find((entry) => entry.name === name) ?? [],
  ),
})

interface Bound {
  bindings?: Record<string, MakerBinding>
  scriptBindings?: Record<string, Record<string, string>>
}

const mapValues = <T, U>(record: Record<string, T>, map: (value: T) => U): Record<string, U> =>
  Object.fromEntries(Object.entries(record).map(([key, value]) => [key, map(value)]))

function renameBindings<T extends Bound>(owner: T, from: string, to: string): T {
  const { bindings, scriptBindings } = owner
  const named = (name: string) => (name === from ? to : name)
  return {
    ...owner,
    ...(bindings && {
      bindings: mapValues(bindings, (binding) =>
        typeof binding === 'string'
          ? named(binding)
          : binding.name === from
            ? { ...binding, name: to }
            : binding,
      ),
    }),
    ...(scriptBindings && {
      scriptBindings: mapValues(scriptBindings, (options) => mapValues(options, named)),
    }),
  }
}

/** Gives an entry another key, in whatever follows it and in the conditions that ask for it. */
export function renameSetting(
  document: MakerDocument,
  from: string,
  wanted: string,
): MakerDocument {
  const key = settingKey(wanted)
  if (key === from) return document
  const property = document.properties.find(({ name }) => name === from)
  // One an opened wallpaper came with is found by the name it had there, and can go back to it
  const cameWith = document.source?.properties.includes(from) ? from : undefined
  const source = property?.source ?? cameWith
  // The wallpaper's own materials name the picture they show, and those files stay as they are
  if (source !== undefined && property?.type === 'scenetexture') return document
  const to = key === source ? key : freeName(document, key)
  // A name is letters, digits and `_`, so it goes in a pattern as it is
  const asked = new RegExp(`(?<![\\w.])${from}(?=\\.value\\b)`, 'g')
  return {
    ...document,
    ...(document.scene && { scene: renameBindings(document.scene, from, to) }),
    layers: document.layers.map((layer) => {
      const renamed = renameBindings(layer, from, to)
      return 'effects' in renamed && renamed.effects
        ? { ...renamed, effects: renamed.effects.map((effect) => renameBindings(effect, from, to)) }
        : renamed
    }),
    properties: document.properties.map((property) => ({
      ...property,
      ...(property.condition && { condition: property.condition.replace(asked, to) }),
      ...(property.name === from && { name: to, source: to === source ? undefined : source }),
    })),
  }
}

/** Adds a choice to a dropdown, with a value none of the others has. */
export const addChoice = (property: MakerUserProperty): MakerUserProperty => {
  const options = property.options ?? []
  const value = String(Math.max(0, ...options.map((option) => Number(option.value) || 0)) + 1)
  return { ...property, options: [...options, { label: `Choice ${value}`, value }] }
}

/** Takes a choice out of a dropdown, which then starts on the first one if it started on it. */
export const removeChoice = (property: MakerUserProperty, value: string): MakerUserProperty => {
  const options = property.options?.filter((option) => option.value !== value) ?? []
  return {
    ...property,
    options,
    value: property.value === value ? (options[0]?.value ?? '') : property.value,
  }
}

/** The conditions on the other settings worth offering: a checkbox on or off, or a dropdown's choice. */
export const conditionChoices = (document: MakerDocument, name: string) =>
  document.properties.flatMap((property) => {
    if (property.name === name) return []
    if (property.type === 'bool')
      return [
        { label: `${property.text} is on`, value: `${property.name}.value == true` },
        { label: `${property.text} is off`, value: `${property.name}.value == false` },
      ]
    if (property.type !== 'combo') return []
    return (property.options ?? []).map((option) => ({
      label: `${property.text}: ${option.label}`,
      value: `${property.name}.value == ${JSON.stringify(option.value)}`,
    }))
  })

/** The settings as the library lists them, for a preview; `folder` is the project's. */
export const previewProperties = (
  document: MakerDocument,
  folder: string,
  language: WallpaperLanguage,
): WallpaperProperty[] =>
  document.properties.map(({ standalone: _standalone, fetchAll: _all, image, ...property }) => ({
    ...property,
    text: property.translations?.[language] || property.text,
    value: property.type === 'usershortcut' ? '' : property.value,
    options: property.options?.map(({ label, value, translations }) => ({
      label: translations?.[language] || label,
      value,
    })),
    image: image && `${folder}/${image}`,
  }))

// ── Translations ───────────────────────────────────────────────────────────

/** Changes one text of the settings: its words, their translations or the phrase they are. */
export const changeSettingText = (
  document: MakerDocument,
  { name, option }: Pick<SettingText, 'name' | 'option'>,
  change: Partial<Pick<SettingText, 'text' | 'translations' | 'phrase'>>,
): MakerDocument =>
  changeUserProperty(document, name, (property) => {
    if (option === undefined) return { ...property, ...change }
    const { text, ...rest } = change
    return {
      ...property,
      options: property.options?.map((entry) =>
        entry.value === option
          ? { ...entry, ...rest, ...(text !== undefined && { label: text }) }
          : entry,
      ),
    }
  })

/** Sets a text in one language; without words, that translation goes. */
export const translateSetting = (
  document: MakerDocument,
  entry: SettingText,
  language: WallpaperLanguage,
  words: string,
): MakerDocument => {
  if (language === 'en-us')
    return words ? changeSettingText(document, entry, { text: words }) : document
  const translations = Object.fromEntries(
    Object.entries({ ...entry.translations, [language]: words }).filter(([, text]) => text),
  )
  return changeSettingText(document, entry, {
    translations: Object.keys(translations).length > 0 ? translations : undefined,
  })
}

/** The languages at least one text is translated to, English aside. */
export const translatedLanguages = (document: MakerDocument): ReadonlySet<string> =>
  new Set(settingTexts(document.properties).flatMap((text) => Object.keys(text.translations ?? {})))

// Wallpaper Engine's phrases need no translation of their own
const ownTexts = (document: MakerDocument) =>
  settingTexts(document.properties).filter(({ phrase }) => !phrase)

/** Every text in every language, empty where it has no translation, as Wallpaper Engine copies them. */
export const translationsJson = (document: MakerDocument): string =>
  JSON.stringify(
    Object.fromEntries(
      WALLPAPER_LANGUAGES.map(({ value: language }) => [
        language,
        Object.fromEntries(
          ownTexts(document).map(({ token, text, translations }) => [
            token,
            language === 'en-us' ? text : (translations?.[language] ?? ''),
          ]),
        ),
      ]),
    ),
    null,
    2,
  )

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * Takes translations copied by `translationsJson` or Wallpaper Engine and filled in elsewhere. Empty
 * ones change nothing. Null when the text is not such a list, or is for none of these settings.
 */
export function pasteTranslations(document: MakerDocument, json: string): MakerDocument | null {
  let pasted: unknown
  try {
    pasted = JSON.parse(json)
  } catch {
    return null
  }
  if (!isRecord(pasted)) return null
  let next = document
  let found = false
  for (const { value: language } of WALLPAPER_LANGUAGES) {
    const words = pasted[language]
    if (!isRecord(words)) continue
    // Read again each time, as an entry holds the translations made so far
    for (const { token } of ownTexts(document)) {
      const text = words[token]
      if (typeof text !== 'string') continue
      found = true
      const entry = ownTexts(next).find((candidate) => candidate.token === token)
      if (text && entry) next = translateSetting(next, entry, language, text)
    }
  }
  return found ? next : null
}
