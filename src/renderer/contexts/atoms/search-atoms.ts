import { Atom } from 'effect/reactivity'
import type { CompatibilityStatus } from '@wallpaperx/contracts/compatibility'
import { DEFAULT_SETTINGS } from '@wallpaperx/contracts/app'
import type { AgeRating, WallpaperFilterType } from '@wallpaperx/contracts/wallpaper'
import type { SortBy, SortOrder } from '@wallpaperx/contracts/sort'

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
export const sortByAtom = Atom.make<SortBy>(DEFAULT_SETTINGS.sortBy).pipe(keep)
export const sortOrderAtom = Atom.make<SortOrder>(DEFAULT_SETTINGS.sortOrder).pipe(keep)
export const filterCompatibilityAtom = Atom.make<CompatibilityStatus[]>([
  ...DEFAULT_SETTINGS.filterCompatibility,
]).pipe(keep)
