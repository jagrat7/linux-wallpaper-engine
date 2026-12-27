import { X } from 'lucide-react'
import { IconButton } from '@/components/ui/icon-button'
import { Sortable, SortableHandle, SortableItem } from '@/components/ui/sortable'
import { StillThumbnail } from '@/components/wallpaper/still-thumbnail'
import type { WallpaperKey } from '@wallpaperx/contracts/provider'
import type { Wallpaper } from '@wallpaperx/contracts/wallpaper'
import { parseWallpaperKey } from '@wallpaperx/wallpaper-key'

interface PlaylistOrderProps {
  /** In play order. The same wallpaper can be in it more than once. */
  items: WallpaperKey[]
  onItemsChange: (items: WallpaperKey[]) => void
  installed: ReadonlyMap<WallpaperKey, Wallpaper>
  onPick: (id: WallpaperKey) => void
}

/** The playlist's wallpapers as numbered tiles, the first one large. Dragging one changes the order. */
export function PlaylistOrder({ items, onItemsChange, installed, onPick }: PlaylistOrderProps) {
  const timesSeen = new Map<WallpaperKey, number>()
  const tiles = items.map((id) => {
    const repeat = timesSeen.get(id) ?? 0
    timesSeen.set(id, repeat + 1)
    return { key: `${repeat}:${id}`, id }
  })
  const reorder = (keys: string[]) =>
    onItemsChange(keys.flatMap((key) => tiles.find((tile) => tile.key === key)?.id ?? []))

  return (
    <Sortable
      orientation="grid"
      value={tiles.map((tile) => tile.key)}
      onValueChange={reorder}
      className="grid grid-cols-3 gap-1"
    >
      {tiles.map(({ key, id }, index) => {
        const wallpaper = installed.get(id)
        const title = wallpaper?.title ?? parseWallpaperKey(id)?.id ?? id
        const name = wallpaper ? title : `${title} is not installed`
        return (
          <SortableItem
            key={key}
            value={key}
            className="group bg-muted/60 aspect-square overflow-hidden first:col-span-2 first:row-span-2"
          >
            <SortableHandle asChild>
              <button
                type="button"
                title={name}
                aria-label={name}
                onClick={() => onPick(id)}
                className="block size-full cursor-grab outline-none after:absolute after:inset-0 focus-visible:after:shadow-[inset_0_0_0_3px_var(--ring),inset_0_0_0_5px_var(--background)] active:cursor-grabbing"
              >
                <StillThumbnail
                  src={wallpaper?.thumbnail ?? ''}
                  alt=""
                  label={wallpaper ? title : 'Not installed'}
                  containerClassName="size-full"
                />
              </button>
            </SortableHandle>
            <span className="bg-background pointer-events-none absolute bottom-0 left-0 min-w-5.5 px-1.5 text-center text-xs leading-5 font-semibold tabular-nums">
              {index + 1}
            </span>
            <IconButton
              icon={X}
              size="sm"
              aria-label={`Remove ${title}`}
              onClick={() => onItemsChange(items.toSpliced(index, 1))}
              className="bg-background text-foreground absolute top-1 right-1 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100"
            />
          </SortableItem>
        )
      })}
    </Sortable>
  )
}
