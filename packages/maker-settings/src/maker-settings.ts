import type { MakerUserProperty } from '@wallpaperx/contracts/maker'

/** Words in a wallpaper's settings that can be translated: an entry's own, or one of its choices'. */
export interface SettingText {
  /** The entry's key. */
  name: string
  /** The value of the choice, when the words are its label. */
  option?: string
  /** What project.json holds in place of the words once they are translated, as Wallpaper Engine names it. */
  token: string
  /** The words in English. */
  text: string
  /** Of `MakerUserProperty`. */
  translations?: MakerUserProperty['translations']
  phrase?: MakerUserProperty['phrase']
}

const plain = (text: string) => text.replace(/[^a-zA-Z0-9_]/g, '_')

/** Every text of the settings that can be translated, in order, each with a token of its own. */
export function settingTexts(properties: readonly MakerUserProperty[]): SettingText[] {
  const taken = new Set<string>()
  const token = (base: string) => {
    let name = `user_${base}`
    for (let attempt = 2; taken.has(name); attempt++) name = `user_${base}_${attempt}`
    taken.add(name)
    return name
  }
  return properties.flatMap(({ name, type, text, translations, phrase, options }) => [
    ...(text && type !== 'image' && type !== 'divider' && type !== 'groupend'
      ? [{ name, token: token(name), text, translations, phrase }]
      : []),
    ...(options ?? []).map(({ label, value, ...option }) => ({
      name,
      option: value,
      token: token(`${name}_${plain(value) || 'option'}`),
      text: label,
      ...option,
    })),
  ])
}
