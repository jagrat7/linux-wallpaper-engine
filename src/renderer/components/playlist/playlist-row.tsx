import { mediaUrl } from '@/lib/platform'
import {
  Clock,
  Moon,
  Sun,
  Shuffle,
  MoreVertical,
  Pencil,
  Trash2,
  Images,
  SkipBack,
  SkipForward,
} from 'lucide-react'
import { useState, useEffect } from 'react'
import { cn, minutesToDelay } from '@/lib/utils'
import { IconButton } from '@/components/ui/icon-button'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/empty-state'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  Carousel,
  CarouselContent,
  CarouselItem,
  CarouselButtons,
  type CarouselApi,
} from '@/components/ui/carousel'
import type { ActivePlaylist, Playlist } from '@wallpaperx/contracts/playlist'
import type { Wallpaper } from '@wallpaperx/contracts/wallpaper'
import { ApplyButton } from '@/components/wallpaper/apply-button'
import { wallpaperKey } from '@wallpaperx/contracts/utils/wallpaper-key'

interface PlaylistRowProps {
  playlist: Playlist
  wallpapers: Wallpaper[]
  isApplying: boolean
  /** Where this playlist rotates, and what each screen shows. */
  playing: ActivePlaylist[]
  onApply: (screen?: string) => Promise<void>
  onStop: (screen?: string | string[]) => Promise<void>
  /** Shows the next or previous item on every screen it rotates on. */
  onStep: (direction: 'next' | 'previous') => void
  onEdit: () => void
  onDelete: () => void
  /**
   * Frosted-glass class, resolved once by the list via `useGlass()`. Passed
   * down so each row does not subscribe to the background state itself.
   */
  glassClassName?: string
}

export function PlaylistRow({
  playlist,
  wallpapers,
  isApplying,
  playing,
  onApply,
  onStop,
  onStep,
  onEdit,
  onDelete,
  glassClassName,
}: PlaylistRowProps) {
  // Get wallpapers for this playlist
  const { items, dayNight } = playlist
  const lists = [
    { half: 'day', ids: items },
    { half: 'night', ids: dayNight?.items ?? [] },
  ] as const
  const playlistWallpapers = lists.flatMap(({ half, ids }) =>
    ids.flatMap((id) => {
      const wallpaper = wallpapers.find((w) => wallpaperKey(w.provider, w.id) === id)
      return wallpaper ? [{ wallpaper, half }] : []
    }),
  )

  const activeScreens = playing.map((entry) => entry.screen)
  // The item each rotating screen shows, at its place in the playlist; paused ones apart
  const shown = new Map(
    playing.map(({ half = 'day', wallpaperId, paused }) => [`${half} ${wallpaperId}`, paused]),
  )
  const interval = minutesToDelay(playlist.settings.delay)

  // Translate vertical wheel/trackpad scroll into horizontal carousel movement
  const [carouselApi, setCarouselApi] = useState<CarouselApi>()

  useEffect(() => {
    if (!carouselApi) return undefined
    const root = carouselApi.rootNode()
    const onWheel = (event: WheelEvent) => {
      const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY
      if (delta === 0) return
      const forward = delta > 0
      if (forward ? carouselApi.canScrollNext() : carouselApi.canScrollPrev()) {
        event.preventDefault()
        if (forward) carouselApi.scrollNext()
        else carouselApi.scrollPrev()
      }
    }
    root.addEventListener('wheel', onWheel, { passive: false })
    return () => root.removeEventListener('wheel', onWheel)
  }, [carouselApi])

  return (
    <div
      className={cn(
        'group border-border bg-card min-h-[200px] overflow-hidden rounded-xl border p-1 transition-all select-none',
        glassClassName,
      )}
    >
      {/* Header with info */}
      <div className="border-ring/30 flex items-center justify-between gap-4 border-b px-4 py-3">
        <div className="flex min-w-0 flex-col gap-1.5">
          <h3 className="truncate text-xl font-bold tracking-tight">{playlist.name}</h3>
          <div className="text-muted-foreground flex items-center gap-3 text-xs">
            {dayNight ? (
              [
                { label: 'Day', icon: Sun, count: items.length },
                { label: 'Night', icon: Moon, count: dayNight.items.length },
              ].map(({ label, icon: Icon, count }) => (
                <span key={label} title={label} className="flex items-center gap-1.5 font-medium">
                  <Icon aria-label={label} className="size-3.5" />
                  {count}
                </span>
              ))
            ) : (
              <span className="flex items-center gap-1.5 font-medium">
                <Images className="size-3.5" />
                {items.length}
              </span>
            )}
            <span className="flex items-center gap-1">
              <Clock className="size-3" />
              {interval.value}
              {interval.unit[0]}
            </span>
            {playlist.settings.order === 'random' && (
              <span className="flex items-center gap-1">
                <Shuffle className="size-3" />
              </span>
            )}
          </div>
        </div>
        <div className="flex items-center gap-2">
          {playing.length > 0 && (
            <div className="flex items-center">
              <IconButton
                icon={SkipBack}
                aria-label="Previous wallpaper"
                title="Previous wallpaper"
                onClick={() => onStep('previous')}
              />
              <IconButton
                icon={SkipForward}
                aria-label="Next wallpaper"
                title="Next wallpaper"
                onClick={() => onStep('next')}
              />
            </div>
          )}
          {/* Apply / Stop button */}
          <ApplyButton
            itemId={`playlist:${playlist.id}`}
            onApply={onApply}
            onStop={onStop}
            isApplying={isApplying}
            activeScreens={activeScreens}
            size="sm"
          />

          {/* Actions menu */}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="icon-sm" variant="ghost" className="size-8">
                <MoreVertical className="size-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={onEdit}>
                <Pencil className="size-4" />
                Edit
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                className="text-destructive hover:text-destructive"
                onClick={onDelete}
              >
                <Trash2 className="text-destructive size-4" />
                Delete
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {/* Wallpaper carousel */}
      {playlistWallpapers.length > 0 ? (
        <Carousel
          opts={{
            align: 'start',
            loop: false,
            dragFree: true,
          }}
          setApi={setCarouselApi}
          className="h-full w-full"
        >
          <CarouselContent className="-ml-3 gap-3 p-3">
            {playlistWallpapers.map(({ wallpaper, half }, index) => {
              const paused = shown.get(`${half} ${wallpaperKey(wallpaper.provider, wallpaper.id)}`)
              return (
                <CarouselItem key={`${index}:${wallpaper.path}`} className="basis-auto pl-3">
                  <div
                    aria-current={paused === undefined ? undefined : 'true'}
                    className={cn(
                      'ring-border/50 relative size-32 overflow-hidden rounded-lg ring-1 transition-all sm:size-36 md:size-40 lg:size-44 xl:size-48',
                      paused === false && 'ring-success ring-2',
                      paused === true && 'ring-warning ring-2',
                    )}
                  >
                    {activeScreens.length === 0 && (
                      <div className="from-card/40 via-card/10 to-card/10 absolute inset-0 z-10 bg-gradient-to-t transition-opacity duration-300 group-hover:opacity-0" />
                    )}

                    <img
                      src={mediaUrl(wallpaper.thumbnail)}
                      alt={wallpaper.title ?? wallpaper.path.split('/').pop() ?? 'Wallpaper'}
                      className="size-full object-cover"
                    />
                    {half === 'night' && (
                      <span
                        title="Plays at night"
                        className="bg-background/80 text-foreground absolute top-2 right-2 rounded-full p-1"
                      >
                        <Moon aria-label="Night" className="size-3" />
                      </span>
                    )}
                  </div>
                </CarouselItem>
              )
            })}
          </CarouselContent>
          <CarouselButtons />
        </Carousel>
      ) : (
        <EmptyState className="-p-10 my-8" icon={Shuffle} title="No wallpapers found" />
      )}
    </div>
  )
}
