import type { Option } from './remote'

/** The main colours the library can be filtered by, around the colour wheel, then grey. */
export const WALLPAPER_COLORS = [
  { label: 'Red', value: 'red', swatch: '#c5222b' },
  { label: 'Orange', value: 'orange', swatch: '#d9762b' },
  { label: 'Yellow', value: 'yellow', swatch: '#d6c22c' },
  { label: 'Lime', value: 'lime', swatch: '#8fcf2e' },
  { label: 'Green', value: 'green', swatch: '#3fc93a' },
  { label: 'Mint', value: 'mint', swatch: '#33c98a' },
  { label: 'Cyan', value: 'cyan', swatch: '#35c6c9' },
  { label: 'Blue', value: 'blue', swatch: '#2f7fd6' },
  { label: 'Indigo', value: 'indigo', swatch: '#3440c4' },
  { label: 'Purple', value: 'purple', swatch: '#7a2fd0' },
  { label: 'Pink', value: 'pink', swatch: '#b52fc4' },
  { label: 'Rose', value: 'rose', swatch: '#cf2f7e' },
  { label: 'Grey', value: 'grey', swatch: '#8a8a86' },
] as const satisfies readonly Option[]

/** A colour the user picked themselves, as `#rrggbb`. */
export type CustomColor = `#${string}`

export const isCustomColor = (color: string): color is CustomColor => /^#[0-9a-f]{6}$/.test(color)

/** One of the colours that stand out most in a picture. */
export interface MainColor {
  /** The library's own colour it counts as. */
  name: (typeof WALLPAPER_COLORS)[number]['value']
  hex: CustomColor
}

/** A colour the library can be filtered by. */
export type WallpaperColor = (typeof WALLPAPER_COLORS)[number]['value'] | CustomColor
