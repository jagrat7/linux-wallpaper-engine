import { useEffect, useState } from 'react'
import { ImageOff, MoreVertical, Pencil, Trash2 } from 'lucide-react'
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
import { cn, minutesToDelay } from '@/lib/utils'
import { PLAYLIST_TIME_UNIT_OPTIONS, type Playlist } from '@wallpaperx/contracts/playlist'
import type { Wallpaper } from '@wallpaperx/contracts/wallpaper'
import { PlaylistBlend } from './playlist-blend'

interface PlaylistRowProps {
  playlist: Playlist
  /** The playlist's installed wallpapers, in play order. */
  wallpapers: Wallpaper[]
  isApplying: boolean
  onApply: (screen?: string) => Promise<void>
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

function describe({ items, settings }: Playlist) {
  const { value, unit } = minutesToDelay(settings.delay)
  const label = PLAYLIST_TIME_UNIT_OPTIONS.find((option) => option.value === unit)?.label
  return [items.length, `${value} ${label}`, settings.order === 'random' && 'Shuffle']
    .filter(Boolean)
    .join(' · ')
}

/** One playlist: a tile that applies it, made of all its pictures, and the pictures beside it. */
export function PlaylistRow({
  playlist,
  wallpapers,
  isApplying,
  onApply,
  onEdit,
  onDelete,
}: PlaylistRowProps) {
  const [carousel, setCarousel] = useState<CarouselApi>()
  useWheelScroll(carousel)

  return (
    <div className="group flex h-46 gap-1 select-none">
      {/* White on black in every theme: the blend behind it is always dark */}
      <div className="relative flex w-46 shrink-0 flex-col overflow-hidden bg-black px-3.5 pt-2.5 pb-3 text-white">
        <PlaylistBlend thumbnails={wallpapers.map((wallpaper) => wallpaper.thumbnail)} />
        <div className="relative">
          <h3
            dir="auto"
            title={playlist.name}
            className="line-clamp-2 text-2xl leading-8 font-bold tracking-tight break-words"
          >
            {playlist.name}
          </h3>
          <p className="text-[13px]">{describe(playlist)}</p>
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
            {wallpapers.map((wallpaper, index) => (
              <CarouselItem key={`${index}:${wallpaper.path}`} className="basis-auto pl-0">
                <StillThumbnail
                  src={mediaUrl(wallpaper.thumbnail)}
                  alt={wallpaper.title}
                  label={wallpaper.title}
                  containerClassName="bg-muted/60 size-46"
                />
              </CarouselItem>
            ))}
          </CarouselContent>
          <CarouselButtons
            className={cn(shownOnHover, '*:bg-background/80 *:disabled:opacity-0')}
          />
        </Carousel>
      ) : (
        <EmptyState className="flex-1 py-0" icon={ImageOff} title="No wallpapers found" />
      )}
    </div>
  )
}
