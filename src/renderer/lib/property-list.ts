import {
  PROPERTY_CONTROL_TYPES,
  UserShortcut,
  type WallpaperProperty,
} from '@wallpaperx/contracts/wallpaper'
import { Option, Schema } from 'effect'
import { evaluateCondition, type ConditionValue } from './property-condition'

/** A run of settings: those outside any group, or one group's under its heading. */
export interface PropertySection {
  heading?: WallpaperProperty
  properties: WallpaperProperty[]
}

export const isPropertyOn = (value: string): boolean =>
  value !== '0' && value !== 'false' && value !== ''

/** Whether an entry is a setting to change, and not part of the layout. */
export const isPropertyControl = ({ type }: Pick<WallpaperProperty, 'type'>): boolean =>
  PROPERTY_CONTROL_TYPES.some((control) => control === type)

// A value as conditions compare it: scene and web wallpapers get the same types from Wallpaper Engine
const typedValue = (type: WallpaperProperty['type'], value: string): ConditionValue =>
  type === 'bool' ? isPropertyOn(value) : type === 'slider' ? Number(value) : value

/**
 * The entries to show while the settings hold `values`, in sections. A group runs to the next group
 * or `groupend`. An entry whose condition cannot be read always shows, as in Wallpaper Engine; a
 * group whose condition fails hides what is in it too.
 */
export function propertySections(
  properties: readonly WallpaperProperty[],
  values: Readonly<Record<string, string>> = {},
): PropertySection[] {
  const current = new Map(
    properties.map(({ name, type, value }) => [name, typedValue(type, values[name] ?? value)]),
  )
  const isShown = ({ condition }: WallpaperProperty) =>
    condition === undefined || evaluateCondition(condition, current) !== false

  const sections: PropertySection[] = [{ properties: [] }]
  let hidden = false
  for (const property of properties) {
    if (property.type === 'group') {
      hidden = !isShown(property)
      if (!hidden) sections.push({ heading: property, properties: [] })
    } else if (property.type === 'groupend') {
      hidden = false
      if (sections.at(-1)?.heading) sections.push({ properties: [] })
    } else if (!hidden && isShown(property)) {
      sections.at(-1)?.properties.push(property)
    }
  }
  return sections.filter(({ heading, properties }) => heading || properties.length > 0)
}

const decodeShortcut = Schema.decodeUnknownOption(Schema.fromJsonString(UserShortcut))

/** What a shortcut's value opens; undefined while it is not assigned. */
export const readShortcut = (value: string): UserShortcut | undefined =>
  Option.getOrUndefined(decodeShortcut(value))
