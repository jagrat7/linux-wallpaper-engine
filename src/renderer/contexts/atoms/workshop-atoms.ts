import { atom } from 'jotai'
import { atomWithStorage } from 'jotai/utils'
import { DEFAULT_SETTINGS } from '@wallpaperx/contracts/app'
import type { WorkshopSortBy } from '@wallpaperx/contracts/workshop'
import type { AgeRating, WallpaperFilterType } from '@wallpaperx/contracts/wallpaper'
import type { BrowseQuery, RemoteId } from '@wallpaperx/contracts/remote'
import type { BrowseSearch } from '@/components/workshop/browse-source.utils'

export type WorkshopMode = 'discover' | 'browse'

export const workshopModeAtom = atomWithStorage<WorkshopMode>('workshop-mode', 'discover')

// The Browse search, with the source it was typed for
export const workshopSearchQueryAtom = atom<BrowseSearch>({ remote: 'steam', query: '' })
export const workshopFilterTypeAtom = atom<WallpaperFilterType[]>([
  ...DEFAULT_SETTINGS.workshopFilterType,
])
export const workshopFilterAgeRatingAtom = atom<AgeRating[]>([
  ...DEFAULT_SETTINGS.workshopFilterAgeRating,
])
export const workshopFilterTagsAtom = atom<string[]>([...DEFAULT_SETTINGS.workshopFilterTags])
export const workshopFilterResolutionAtom = atom<string[]>([
  ...DEFAULT_SETTINGS.workshopFilterResolution,
])
export const workshopSortByAtom = atom<WorkshopSortBy>(DEFAULT_SETTINGS.workshopSortBy)

// The sort and filters picked for each remote other than Steam, whose are saved in settings
export const browseChoicesAtom = atom<
  Partial<Record<RemoteId, Required<Pick<BrowseQuery, 'filters'>> & Pick<BrowseQuery, 'sort'>>>
>({})

export const unsubscribedWorkshopIdsAtom = atom<Set<string>>(new Set<string>())

export const addUnsubscribedWorkshopIdAtom = atom(null, (_get, set, workshopId: string) => {
  set(unsubscribedWorkshopIdsAtom, (previousIds: Set<string>) => {
    const nextIds = new Set(previousIds)
    nextIds.add(workshopId)
    return nextIds
  })
})

export const removeUnsubscribedWorkshopIdAtom = atom(null, (_get, set, workshopId: string) => {
  set(unsubscribedWorkshopIdsAtom, (previousIds: Set<string>) => {
    const nextIds = new Set(previousIds)
    nextIds.delete(workshopId)
    return nextIds
  })
})
