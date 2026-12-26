import { Schema } from 'effect'
import { Atom } from 'effect/reactivity'
import { DEFAULT_SETTINGS } from '@wallpaperx/contracts/app'
import type { WorkshopSortBy } from '@wallpaperx/contracts/workshop'
import type { AgeRating, WallpaperFilterType } from '@wallpaperx/contracts/wallpaper'
import type { BrowseQuery, RemoteId } from '@wallpaperx/contracts/remote'
import type { BrowseSearch } from '@/components/workshop/browse-source.utils'
import { localStorageAtom } from '@/lib/utils'

const keep = Atom.keepAlive

const WorkshopMode = Schema.Literals(['discover', 'browse'])
export type WorkshopMode = typeof WorkshopMode.Type

export const workshopModeAtom = localStorageAtom('workshop-mode', WorkshopMode, 'discover')

// The Browse search, with the source it was typed for
export const workshopSearchQueryAtom = Atom.make<BrowseSearch>({ remote: 'steam', query: '' }).pipe(
  keep,
)
export const workshopFilterTypeAtom = Atom.make<WallpaperFilterType[]>([
  ...DEFAULT_SETTINGS.workshopFilterType,
]).pipe(keep)
export const workshopFilterAgeRatingAtom = Atom.make<AgeRating[]>([
  ...DEFAULT_SETTINGS.workshopFilterAgeRating,
]).pipe(keep)
export const workshopFilterTagsAtom = Atom.make<string[]>([
  ...DEFAULT_SETTINGS.workshopFilterTags,
]).pipe(keep)
export const workshopFilterResolutionAtom = Atom.make<string[]>([
  ...DEFAULT_SETTINGS.workshopFilterResolution,
]).pipe(keep)
export const workshopSortByAtom = Atom.make<WorkshopSortBy>(DEFAULT_SETTINGS.workshopSortBy).pipe(
  keep,
)

// The sort and filters picked for each remote other than Steam, whose are saved in settings
export const browseChoicesAtom = Atom.make<
  Partial<Record<RemoteId, Required<Pick<BrowseQuery, 'filters'>> & Pick<BrowseQuery, 'sort'>>>
>({}).pipe(keep)

export const unsubscribedWorkshopIdsAtom = Atom.make<Set<string>>(new Set<string>()).pipe(keep)

export const addUnsubscribedWorkshopIdAtom = Atom.writable(
  () => null,
  (ctx, workshopId: string) => {
    const nextIds = new Set(ctx.get(unsubscribedWorkshopIdsAtom))
    nextIds.add(workshopId)
    ctx.set(unsubscribedWorkshopIdsAtom, nextIds)
  },
)

export const removeUnsubscribedWorkshopIdAtom = Atom.writable(
  () => null,
  (ctx, workshopId: string) => {
    const nextIds = new Set(ctx.get(unsubscribedWorkshopIdsAtom))
    nextIds.delete(workshopId)
    ctx.set(unsubscribedWorkshopIdsAtom, nextIds)
  },
)
