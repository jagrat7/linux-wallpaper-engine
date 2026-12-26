import { Schema } from 'effect'
import { Atom } from 'effect/reactivity'
import type { CompatibilityStatus } from '@wallpaperx/contracts/compatibility'
import { DEFAULT_SETTINGS } from '@wallpaperx/contracts/app'
import type { AgeRating, WallpaperFilterType } from '@wallpaperx/contracts/wallpaper'
import { WALLPAPER_COLORS, type WallpaperColor } from '@wallpaperx/contracts/color'
import type { SortBy, SortOrder } from '@wallpaperx/contracts/sort'
import { localStorageAtom } from '@/lib/utils'

const keep = Atom.keepAlive

export const searchQueryAtom = Atom.make('').pipe(keep)
export const filterTypeAtom = Atom.make<WallpaperFilterType[]>([
  ...DEFAULT_SETTINGS.filterType,
]).pipe(keep)
export const filterAgeRatingAtom = Atom.make<AgeRating[]>([
  ...DEFAULT_SETTINGS.filterAgeRating,
]).pipe(keep)
export const filterTagsAtom = Atom.make<string[]>([...DEFAULT_SETTINGS.filterTags]).pipe(keep)
export const availableTagsAtom = Atom.make<string[]>([]).pipe(keep)
export const filterResolutionAtom = Atom.make<string[]>([
  ...DEFAULT_SETTINGS.filterResolution,
]).pipe(keep)
export const availableResolutionsAtom = Atom.make<string[]>([]).pipe(keep)
export const filterColorAtom = Atom.make<WallpaperColor[]>([...DEFAULT_SETTINGS.filterColor]).pipe(
  keep,
)
export const sortByAtom = Atom.make<SortBy>(DEFAULT_SETTINGS.sortBy).pipe(keep)
export const sortOrderAtom = Atom.make<SortOrder>(DEFAULT_SETTINGS.sortOrder).pipe(keep)
export const filterCompatibilityAtom = Atom.make<CompatibilityStatus[]>([
  ...DEFAULT_SETTINGS.filterCompatibility,
]).pipe(keep)

// Each wallpaper's main colours, strongest first, read from its preview the first time a colour is picked
export const wallpaperColorsAtom = localStorageAtom(
  'wallpaper-colors',
  Schema.Record(
    Schema.String,
    Schema.Array(
      Schema.Struct({
        name: Schema.Literals(WALLPAPER_COLORS.map(({ value }) => value)),
        hex: Schema.TemplateLiteral(['#', Schema.String]),
      }),
    ),
  ),
  {},
)

// What the user changed about a bar's colours, per library or remote
export const barColorsAtom = localStorageAtom(
  'bar-colors',
  Schema.Record(
    Schema.String,
    Schema.Struct({ hidden: Schema.Array(Schema.String), custom: Schema.Array(Schema.String) }),
  ),
  {},
)

// The filter options pinned to the bar, as `<filter>:<option>`, per library or remote
export const pinnedFiltersAtom = localStorageAtom(
  'pinned-filters',
  Schema.Record(Schema.String, Schema.Array(Schema.String)),
  {},
)
