import { useEffect, useState } from 'react'
import { ImageOff, Moon, MoreVertical, Pencil, SkipBack, SkipForward, Trash2 } from 'lucide-react'
import { EmptyState } from '@/components/empty-state'
import { Button } from '@/components/ui/button'
import {
  Carousel,
  CarouselButtons,
  CarouselContent,
  CarouselItem,
  type CarouselApi,
} from '@/components/ui/carousel'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { ApplyButton } from '@/components/wallpaper/apply-button'
import { StillThumbnail } from '@/components/wallpaper/still-thumbnail'
import { mediaUrl } from '@/lib/platform'
import { cn } from '@/lib/utils'
import type { ActivePlaylist, Playlist, PlaylistHalf } from '@wallpaperx/contracts/playlist'
import type { Wallpaper } from '@wallpaperx/contracts/wallpaper'
import { wallpaperKey } from '@wallpaperx/wallpaper-key'
import { PlaylistBlend } from './playlist-blend'
import { PlaylistFacts } from './playlist-facts'

interface PlaylistRowProps {
  playlist: Playlist
  /** The installed wallpapers it plays with the desktop's theme, in play order, the day's before the night's. */
  wallpapers: { wallpaper: Wallpaper; half: PlaylistHalf }[]
  isApplying: boolean
  /** Where this playlist rotates, and what each screen shows. */
  playing: ActivePlaylist[]
  onApply: (screen?: string) => Promise<void>
  /** Shows the next or previous item on every screen it rotates on. */
  onStep: (direction: 'next' | 'previous') => void
  onEdit: () => void
  onDelete: () => void
}

const shownOnHover =
  'opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-has-focus-visible:opacity-100 has-aria-expanded:opacity-100 motion-reduce:transition-none [@media(hover:none)]:opacity-100'

/** Lets the wheel move the carousel sideways, and the page again once the carousel is at its end. */
function useWheelScroll(carousel: CarouselApi) {
  useEffect(() => {
    if (!carousel) return undefined
    const root = carousel.rootNode()
    const onWheel = (event: WheelEvent) => {
      const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY
      if (delta === 0) return
      const forward = delta > 0
      if (forward ? carousel.canScrollNext() : carousel.canScrollPrev()) {
        event.preventDefault()
        if (forward) carousel.scrollNext()
        else carousel.scrollPrev()
      }
    }
    root.addEventListener('wheel', onWheel, { passive: false })
    return () => root.removeEventListener('wheel', onWheel)
  }, [carousel])
}

/** One playlist: a tile that applies it, made of all its pictures, and the pictures beside it. */
export function PlaylistRow({
  playlist,
  wallpapers,
  isApplying,
  playing,
  onApply,
  onStep,
  onEdit,
  onDelete,
}: PlaylistRowProps) {
  const [carousel, setCarousel] = useState<CarouselApi>()
  useWheelScroll(carousel)
  // The item each rotating screen shows, and whether it is paused
  const shown = new Map(
    playing.map(({ half = 'day', wallpaperId, paused }) => [`${half} ${wallpaperId}`, paused]),
  )

  return (
    <div className="group flex h-46 gap-1 select-none">
      {/* White on black in every theme: the blend behind it is always dark */}
      <div className="relative flex w-46 shrink-0 flex-col overflow-hidden bg-black px-3.5 pt-2.5 pb-3 text-white">
        <PlaylistBlend thumbnails={wallpapers.map(({ wallpaper }) => wallpaper.thumbnail)} />
        <div className="relative">
          <h3
            dir="auto"
            title={playlist.name}
            className="line-clamp-2 text-2xl leading-8 font-bold tracking-tight break-words"
          >
            {playlist.name}
          </h3>
          <PlaylistFacts playlist={playlist} />
        </div>

        <div
          className={cn(
            'z-10 mt-auto flex items-center',
            shownOnHover,
            isApplying && 'opacity-100',
          )}
        >
          <ApplyButton
            variant="tile"
            itemId={`playlist:${playlist.id}`}
            onApply={onApply}
            isApplying={isApplying}
            className="min-w-0 flex-1"
          />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label="More actions"
                className="relative -mr-1.5 size-7 hover:bg-white/15 hover:text-white dark:hover:bg-white/15"
              >
                <MoreVertical className="size-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {playing.length > 0 && (
                <>
                  <DropdownMenuItem onClick={() => onStep('next')}>
                    <SkipForward className="size-4" />
                    Next wallpaper
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => onStep('previous')}>
                    <SkipBack className="size-4" />
                    Previous wallpaper
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                </>
              )}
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

      {wallpapers.length > 0 ? (
        <Carousel
          opts={{ align: 'start', loop: false, dragFree: true }}
          setApi={setCarousel}
          className="min-w-0 flex-1"
        >
          <CarouselContent className="ml-0 gap-1">
            {wallpapers.map(({ wallpaper, half }, index) => {
              const paused = shown.get(`${half} ${wallpaperKey(wallpaper.provider, wallpaper.id)}`)
              return (
                <CarouselItem
                  key={`${index}:${wallpaper.path}`}
                  aria-current={paused === undefined ? undefined : 'true'}
                  className={cn(
                    'relative basis-auto pl-0',
                    // Over the picture, as the carousel would cut off a ring around it
                    paused !== undefined &&
                      'after:pointer-events-none after:absolute after:inset-0 after:border-3',
                    paused ? 'after:border-warning' : 'after:border-success',
                  )}
                >
                  <StillThumbnail
                    src={mediaUrl(wallpaper.thumbnail)}
                    alt={wallpaper.title}
                    label={wallpaper.title}
                    containerClassName="bg-muted/60 size-46"
                  />
                  {half === 'night' && (
                    <span
                      title="Plays at night"
                      className="bg-background/80 text-foreground absolute top-2 right-2 p-1"
                    >
                      <Moon aria-label="Night" className="size-3.5" />
                    </span>
                  )}
                </CarouselItem>
              )
            })}
          </CarouselContent>
          <CarouselButtons
            className={cn(shownOnHover, '*:bg-background/80 *:disabled:opacity-0')}
          />
        </Carousel>
      ) : (
        <EmptyState
          className="flex-1 py-0"
          icon={ImageOff}
          title={
            playlist.items.length > 0 &&
            playlist.wallpapers.length === 0 &&
            playlist.resting.length === 0
              ? 'Nothing plays with your current theme'
              : 'No wallpapers found'
          }
        />
      )}
    </div>
  )
}
