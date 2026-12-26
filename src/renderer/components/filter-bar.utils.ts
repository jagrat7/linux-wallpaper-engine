import type { FilterField, Option } from '@wallpaperx/contracts/remote'

/** One option of one filter, such as Anime in Tags. */
export interface FilterOption {
  field: FilterField
  option: Option
}

// The filter pinned until the user pins their own: the first of these with few enough options
const STARTING_FILTERS = ['type', 'category', 'tone']
const MAX_STARTING_PINS = 6
// The filters that say what is in a picture, as search words do
const SEARCH_WORD_FILTERS = ['tags', 'category']
// Rare enough to leave off the bar until it is pinned
const NOT_PINNED_AT_START = 'type:application'

/** Whether `field`'s options can be typed in the search as `#tag`. */
export const isTagField = (field: FilterField) => SEARCH_WORD_FILTERS.includes(field.key)

/** An option's name in a list of pins. */
export const pinId = (field: FilterField, option: Option) => `${field.key}:${option.value}`

/** Whether `field` is drawn as a strip of colours instead of a list of names. */
export const isColorField = (field: FilterField) =>
  field.options.length > 0 && field.options.every((option) => option.swatch)

/** Whether `field` has too many options to stand beside the others. */
export const isLongList = (field: FilterField) => field.options.length > 15

/** The pins of a bar the user has not changed. */
export function startingPins(fields: readonly FilterField[]): string[] {
  const field = STARTING_FILTERS.flatMap((key) =>
    fields.filter((candidate) => candidate.key === key),
  ).find((candidate) => candidate.options.length <= MAX_STARTING_PINS)
  if (!field) return []
  return field.options
    .map((option) => pinId(field, option))
    .filter((id) => id !== NOT_PINNED_AT_START)
}

/** The options `pins` names, in pin order. One the filters no longer offer is skipped. */
export function pinnedOptions(
  fields: readonly FilterField[],
  pins: readonly string[],
): FilterOption[] {
  const byId = new Map(
    fields.flatMap((field) =>
      field.options.map((option) => [pinId(field, option), { field, option }] as const),
    ),
  )
  return pins.flatMap((id) => byId.get(id) ?? [])
}

/** The picked options the bar does not already show, as a pin or a colour. */
export function unpinnedPicks(
  fields: readonly FilterField[],
  selected: Record<string, string[]>,
  pins: readonly string[],
): FilterOption[] {
  const onBar = new Set(
    pinnedOptions(fields, pins).map(({ field, option }) => pinId(field, option)),
  )
  return fields
    .filter((field) => !isColorField(field))
    .flatMap((field) =>
      (selected[field.key] ?? []).map((value) => ({
        field,
        // A picked value the filter no longer lists still filters, so it still shows
        option: field.options.find((option) => option.value === value) ?? { label: value, value },
      })),
    )
    .filter(({ field, option }) => !onBar.has(pinId(field, option)))
}

/**
 * Whether a pick that is not pinned still shows on the bar. The other filters are set once and left on, so they are only
 * counted; one its filter no longer lists shows too, as the filter list has nothing to turn off.
 */
export const showsOnBar = ({ field, option }: FilterOption) =>
  isTagField(field) || !field.options.includes(option)

/** An option's name away from its filter's heading, where "G" or "Unknown" alone would say nothing. */
export const standaloneLabel = ({ field, option }: FilterOption) =>
  field.key === 'ageRating' || option.value.toLowerCase() === 'unknown'
    ? `${field.label}: ${option.label}`
    : option.label

const SCREEN_AREA = 160
const MAX_SCREEN_WIDTH = 24

/** The size in px of a small screen shaped like `value`, such as `3440x1440` or `9x16`; 16:9 if it names no size. */
export function screenShape(value: string): { width: number; height: number } {
  const [, w, h] = /(\d+)\s*[x:]\s*(\d+)/i.exec(value) ?? []
  const ratio = Number(w) / Number(h) || 16 / 9
  // Of equal area, so a wide one doesn't look bigger than a square one
  const width = Math.min(Math.sqrt(SCREEN_AREA * ratio), MAX_SCREEN_WIDTH)
  return { width: Math.round(width), height: Math.max(Math.round(width / ratio), 5) }
}

/** A `#tag` being typed at the end of the search. */
export interface TypedTag {
  /** The search before it. */
  before: string
  /** What follows the `#`, which can be several words. */
  text: string
  /** The tags it could be, never none; those that start with it first. */
  matches: FilterOption[]
  /** The tag it names in full, followed by a space, where no longer tag goes on that way. */
  finished?: FilterOption
}

const name = ({ option }: FilterOption) => option.label.toLowerCase()

/** Reads the `#tag` at the end of `search`. A `#` that fits no tag is part of the search. */
export function readTypedTag(search: string, fields: readonly FilterField[]): TypedTag | undefined {
  const [, before, text] = /^(|.*\s)#([^#]*)$/.exec(search) ?? []
  if (text === undefined) return undefined
  const typed = text.trimStart().toLowerCase()
  const tags = fields
    .filter(isTagField)
    .flatMap((field) => field.options.map((option) => ({ field, option })))
  const starting = tags.filter((tag) => name(tag).startsWith(typed))
  const finished =
    typed.endsWith(' ') && starting.length === 0
      ? tags.find((tag) => name(tag) === typed.trimEnd())
      : undefined
  const matches = finished
    ? [finished]
    : [
        ...starting.toSorted((a, b) => Number(name(b) === typed) - Number(name(a) === typed)),
        ...tags.filter((tag) => !starting.includes(tag) && name(tag).includes(typed)),
      ]
  return matches.length > 0 ? { before, text, matches, finished } : undefined
}
