import { useCallback, useState } from 'react'
import { DISCOVER_SECTION_BATCH_SIZE } from '@wallpaperx/contracts/grid'
import { useAtomSet, useAtomValue } from '@effect/atom-react'
import { WorkshopConnectionPrompt } from './workshop-connection-prompt'
import { WorkshopHomeRow } from './workshop-home-row'
import { previewsAtom } from '@/contexts/atoms/workshop-atoms'
import type { WallpaperActions } from '@/hooks/use-wallpaper-actions'
import { dataOf, errorOf, isLoading, rpcMutation, rpcQuery } from '@/lib/rpc'
import type { AppSettings } from '@wallpaperx/contracts/app'
import type { WallpaperKey } from '@wallpaperx/contracts/provider'
import type { RemoteId, RemoteSection } from '@wallpaperx/contracts/remote'
import type { Wallpaper } from '@wallpaperx/contracts/wallpaper'
import { wallpaperKey } from '@wallpaperx/wallpaper-key'
import {
  DEFAULT_FAVORITE_DISCOVER_SECTION_IDS,
  DISCOVER_SECTION_LIMIT,
} from '@wallpaperx/contracts/workshop'

const updateSettingsAtom = rpcMutation('settings.update', {
  optimistic: (input) => [
    rpcQuery('settings.get'),
    (current: AppSettings | undefined) => current && { ...current, ...input },
  ],
})

// A topic keeps its place until the app closes, and gets another one the next time
const luck = new Map<string, number>()
const luckOf = (id: string) => {
  const known = luck.get(id) ?? Math.random()
  luck.set(id, known)
  return known
}

/** Favourites first, then the sorts, such as Trending, then the topics, mixed. */
const rankOf = ({ id, query }: RemoteSection, favorites: readonly string[]) =>
  (favorites.includes(id) ? 0 : 2) + (query.sort === undefined ? 1 + luckOf(id) / 2 : 0)

interface WorkshopHomeProps {
  remote: RemoteId
  sections: RemoteSection[]
  /** What the topics are sorted by. */
  sort: string | undefined
  filters: Record<string, string[]>
  selectedKey: WallpaperKey | undefined
  onCardClick: (wallpaper: Wallpaper) => void
  onClose: () => void
  actions: WallpaperActions
  onSeeAll: (section: RemoteSection) => void
}

/** Browse before anything is looked for: two rows of each of the source's sections. */
export function WorkshopHome({
  remote,
  sections,
  sort,
  filters,
  selectedKey,
  onCardClick,
  onClose,
  actions,
  onSeeAll,
}: WorkshopHomeProps) {
  // Two rows can hold the same wallpaper, and it opens only where it was clicked
  const [openIn, setOpenIn] = useState<string | null>(null)
  const favorites =
    useAtomValue(rpcQuery('settings.get'), dataOf)?.favoriteDiscoverSectionIds ??
    DEFAULT_FAVORITE_DISCOVER_SECTION_IDS
  const updateSettings = useAtomSet(updateSettingsAtom)
  const [shown, setShown] = useState(DISCOVER_SECTION_BATCH_SIZE)
  const ordered = sections
    .toSorted((a, b) => rankOf(a, favorites) - rankOf(b, favorites))
    .slice(0, shown)
  const previews = useAtomValue(
    previewsAtom({
      remote,
      queries: ordered.map(({ query }) => ({
        sort,
        ...query,
        filters: { ...filters, ...query.filters },
        limit: DISCOVER_SECTION_LIMIT,
      })),
    }),
  )
  const open = useCallback(
    (id: string, wallpaper: Wallpaper) => {
      const isSame = wallpaperKey(wallpaper.provider, wallpaper.id) === selectedKey
      setOpenIn(id)
      if (!isSame || id === openIn) onCardClick(wallpaper)
    },
    [selectedKey, openIn, onCardClick],
  )

  const showsMore = shown < sections.length && !previews.some(isLoading)
  /** Adds the next sections once the end of these is near. */
  const loadMore = useCallback((end: HTMLDivElement) => {
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) setShown((count) => count + DISCOVER_SECTION_BATCH_SIZE)
      },
      { rootMargin: '360px 0px' },
    )
    observer.observe(end)
    return () => observer.disconnect()
  }, [])

  const error = previews.map(errorOf).find(Boolean)
  if (error) return <WorkshopConnectionPrompt remote={remote} message={error.message} />

  return (
    <div className="space-y-8">
      {ordered.map((section, i) => {
        const { id, title } = section
        return (
          <WorkshopHomeRow
            key={id}
            title={title}
            remote={remote}
            items={dataOf(previews[i])?.items}
            isFavorite={favorites.includes(id)}
            selectedKey={openIn === id ? selectedKey : undefined}
            onCardClick={(wallpaper) => open(id, wallpaper)}
            onClose={onClose}
            actions={actions}
            onFavoriteToggle={() =>
              updateSettings({
                favoriteDiscoverSectionIds: favorites.includes(id)
                  ? favorites.filter((one) => one !== id)
                  : [...favorites, id],
              })
            }
            onSeeAll={() => onSeeAll(section)}
          />
        )
      })}
      {showsMore && <div ref={loadMore} />}
    </div>
  )
}
