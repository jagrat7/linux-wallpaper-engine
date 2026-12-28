import { X } from 'lucide-react'
import { IconButton } from '@/components/ui/icon-button'
import { Sortable, SortableHandle, SortableItem } from '@/components/ui/sortable'
import { StillThumbnail } from '@/components/wallpaper/still-thumbnail'
import { cn } from '@/lib/utils'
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

const COLUMNS = 3
/** Where the tiles of the first row, and of the others, grow from, so none grows out of the list. */
const GROWS_FROM = [
  ['origin-top-left', 'origin-top', 'origin-top-right'],
  ['origin-left', 'origin-center', 'origin-right'],
]

/** The playlist's wallpapers as numbered tiles that grow under the pointer. Dragging one changes the order. */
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
          <SortableItem key={key} value={key} className="group/tile aspect-square hover:z-10">
            <div
              className={cn(
                'bg-muted relative size-full overflow-hidden transition-[scale] duration-150 ease-out group-hover/tile:scale-145 group-hover/tile:delay-75 group-data-dragging/tile:scale-100 motion-reduce:transition-none',
                GROWS_FROM[index < COLUMNS ? 0 : 1]?.[index % COLUMNS],
              )}
            >
              <SortableHandle asChild className="touch-manipulation">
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
                className="bg-background text-foreground absolute top-1 right-1 size-5 opacity-0 group-hover/tile:opacity-100 focus-visible:opacity-100 [&_svg]:size-3 [@media(hover:none)]:size-7 [@media(hover:none)]:opacity-100"
              />
            </div>
          </SortableItem>
        )
      })}
    </Sortable>
  )
}
