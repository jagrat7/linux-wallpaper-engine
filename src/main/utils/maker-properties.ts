import { PROPERTY_LAYOUT_TYPES } from '@wallpaperx/contracts/wallpaper'
import type { MakerUserProperty } from '@wallpaperx/contracts/maker'
import { settingTexts, type SettingText } from '@wallpaperx/maker-settings'

// What each type of setting holds besides its name, as Wallpaper Engine 2.9's editor writes it
function typeFields(property: MakerUserProperty): Record<string, unknown> {
  const { type, value } = property
  switch (type) {
    case 'bool':
      return { value: value === '1' }
    case 'slider': {
      const step = property.step ?? 0.1
      // The number of decimals, and one more
      const precision = Math.min(4, 1 + Math.max(0, Math.ceil(-Math.log10(step) - 1e-9)))
      return {
        value: Number(value),
        min: property.min ?? 0,
        max: property.max ?? 1,
        step,
        ...(precision > 1 && { fraction: true, precision }),
      }
    }
    case 'usershortcut':
      return { value: '' }
    case 'file':
      return { value, fileType: property.fileType ?? 'image' }
    case 'directory':
      return {
        value,
        fileType: property.fileType ?? 'image',
        mode: property.fetchAll ? 'fetchall' : 'ondemand',
      }
    case 'text':
      return { value, alerttype: property.alert ?? 'none' }
    case 'image':
      return {
        value,
        image: property.image ?? '',
        alignment: property.fit ? 'fit' : 'center',
        url: property.url ?? '',
      }
    case 'divider':
      return {
        value,
        style: property.divider ?? 'fade',
        ...(property.color && { color: property.color }),
        ...(property.hue !== undefined && { hue: property.hue }),
      }
    case 'groupend':
      return {}
    default:
      return { value }
  }
}

const isTranslated = ({ translations }: SettingText) =>
  Object.values(translations ?? {}).some(Boolean)

/**
 * project.json's `general.properties` for a wallpaper's settings, and the `localization` its
 * translated texts are looked up in, when there are any.
 */
export function projectSettings(properties: readonly MakerUserProperty[]) {
  const texts = settingTexts(properties)
  const localization: Record<string, Record<string, string>> = {}
  for (const { token, text, translations } of texts.filter(isTranslated)) {
    for (const [language, words] of Object.entries({ ...translations, 'en-us': text }))
      if (words) (localization[language] ??= {})[token] = words
  }
  const words = (name: string, option?: string) => {
    const found = texts.find((entry) => entry.name === name && entry.option === option)
    if (!found) return undefined
    return found.phrase ?? (isTranslated(found) ? found.token : found.text)
  }
  const layout: readonly string[] = PROPERTY_LAYOUT_TYPES
  return {
    properties: Object.fromEntries(
      properties.map((property, index) => {
        const { name, type, options, condition } = property
        const text = words(name) ?? (layout.includes(type) ? undefined : property.text)
        return [
          name,
          {
            index,
            order: 100 + index,
            type,
            ...(text !== undefined && { text }),
            ...typeFields(property),
            ...(type === 'combo' && {
              options: (options ?? []).map(({ label, value }) => ({
                label: words(name, value) ?? label,
                value,
              })),
            }),
            ...(condition?.trim() && type !== 'groupend' && { condition: condition.trim() }),
          },
        ]
      }),
    ),
    ...(Object.keys(localization).length > 0 && { localization }),
  }
}
