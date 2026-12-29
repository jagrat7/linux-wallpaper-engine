import { useCallback, useState } from 'react'
import { Moon, Palette, Sun, SunMoon, X } from 'lucide-react'
import { IconButton } from '@/components/ui/icon-button'
import { Sortable, SortableHandle, SortableItem } from '@/components/ui/sortable'
import { StillThumbnail } from '@/components/wallpaper/still-thumbnail'
import { itemRef } from '@/hooks/use-playlist-editor'
import { cn, wallpaperGridStyle } from '@/lib/utils'
import { WALLPAPER_GRID_GAP } from '@wallpaperx/contracts/grid'
import type { PlaylistItem, PlaylistWhen } from '@wallpaperx/contracts/playlist'
import type { WallpaperKey } from '@wallpaperx/contracts/provider'
import type { Wallpaper } from '@wallpaperx/contracts/wallpaper'
import { parseWallpaperKey } from '@wallpaperx/wallpaper-key'
import { WhenMenu, whenLabel } from './when-menu'

/** The desktop's theme now, as the editor shows it. */
export interface DesktopTheme {
  /** Null when the desktop has none the app can find. */
  name: string | null
  /** The installed wallpapers it comes with. */
  wallpapers: Wallpaper[]
  /** Every theme the desktop has, by name. */
  all: string[]
}

interface PlaylistOrderProps {
  /** In play order. The same wallpaper can be in it more than once. */
  items: PlaylistItem[]
  onItemsChange: (items: PlaylistItem[]) => void
  onAddTheme: () => void
  installed: ReadonlyMap<WallpaperKey, Wallpaper>
  theme: DesktopTheme
  onPick: (id: WallpaperKey) => void
}

const TILE_WIDTH = 96
const columnsIn = (width: number) =>
  Math.max(2, Math.floor((width + WALLPAPER_GRID_GAP) / (TILE_WIDTH + WALLPAPER_GRID_GAP)))

/** Where a tile grows from, so none grows out of the list. */
const growsFrom = (index: number, columns: number) => {
  const column = index % columns
  const side = column === 0 ? 'left' : column === columns - 1 ? 'right' : 'center'
  return `${side} ${index < columns ? 'top' : 'center'}`
}

const WHEN_ICONS = { dark: Moon, light: Sun } as const
const whenIcon = (when?: PlaylistWhen) => (when?.scheme ? WHEN_ICONS[when.scheme] : SunMoon)

const corner =
  'bg-background text-foreground absolute right-1 size-5 focus-visible:opacity-100 [&_svg]:size-3 [@media(hover:none)]:size-7 [@media(hover:none)]:opacity-100'
const onHover = 'opacity-0 group-hover/tile:opacity-100 aria-expanded:opacity-100'

/**
 * The playlist's items as numbered tiles that grow under the pointer: wallpapers, and one for
 * whatever the desktop's theme comes with. Dragging one changes the order.
 */
export function PlaylistOrder({
  items,
  onItemsChange,
  onAddTheme,
  installed,
  theme,
  onPick,
}: PlaylistOrderProps) {
  const [columns, setColumns] = useState(3)
  const measure = useCallback((list: HTMLDivElement) => {
    const update = () => setColumns(columnsIn(list.clientWidth))
    update()
    const observer = new ResizeObserver(update)
    observer.observe(list)
    return () => observer.disconnect()
  }, [])

  const timesSeen = new Map<string, number>()
  const tiles = items.map((item) => {
    const ref = itemRef(item)
    const repeat = timesSeen.get(ref) ?? 0
    timesSeen.set(ref, repeat + 1)
    return { key: `${repeat}:${ref}`, item }
  })
  const reorder = (keys: string[]) =>
    onItemsChange(keys.flatMap((key) => tiles.find((tile) => tile.key === key)?.item ?? []))
  const setWhen = (index: number, when: PlaylistWhen | undefined) =>
    onItemsChange(
      items.map((item, at): PlaylistItem => {
        if (at !== index) return item
        const { when: _before, ...rest } = item
        return when ? { ...rest, when } : rest
      }),
    )

  /** What a tile shows: its name, its picture, and why it plays nothing now. */
  const describe = (item: PlaylistItem) => {
    if (item.kind === 'theme') {
      const missing = theme.name ? `None in ${theme.name}` : 'No themes found'
      return {
        title: 'Desktop theme',
        thumbnail: theme.wallpapers[0]?.thumbnail,
        missing: theme.wallpapers.length === 0 && missing,
      }
    }
    const wallpaper = installed.get(item.id)
    return {
      title: wallpaper?.title ?? parseWallpaperKey(item.id)?.id ?? item.id,
      thumbnail: wallpaper?.thumbnail,
      missing: !wallpaper && 'Not installed',
    }
  }

  return (
    <Sortable
      orientation="grid"
      value={tiles.map((tile) => tile.key)}
      onValueChange={reorder}
      ref={measure}
      style={wallpaperGridStyle(columns)}
    >
      {tiles.map(({ key, item }, index) => {
        const { title, thumbnail, missing } = describe(item)
        const name = missing ? `${title}: ${missing}` : title
        return (
          <SortableItem
            key={key}
            value={key}
            className="group/tile aspect-square hover:z-10 has-aria-expanded:z-10"
          >
            <div
              style={{ transformOrigin: growsFrom(index, columns) }}
              className="bg-muted relative size-full overflow-hidden transition-[scale] duration-150 ease-out group-hover/tile:scale-145 group-hover/tile:delay-75 group-has-aria-expanded/tile:scale-145 group-data-dragging/tile:scale-100 motion-reduce:transition-none"
            >
              <SortableHandle asChild className="touch-manipulation">
                <button
                  type="button"
                  title={name}
                  aria-label={name}
                  onClick={item.kind === 'wallpaper' ? () => onPick(item.id) : undefined}
                  className="block size-full cursor-grab outline-none after:absolute after:inset-0 focus-visible:after:shadow-[inset_0_0_0_3px_var(--ring),inset_0_0_0_5px_var(--background)] active:cursor-grabbing"
                >
                  <StillThumbnail
                    src={thumbnail ?? ''}
                    alt=""
                    label={missing || title}
                    containerClassName="size-full"
                  />
                  {item.kind === 'theme' && !missing && (
                    // White on black in every theme: a picture is behind it
                    <span className="absolute inset-0 flex flex-col items-center justify-center gap-0.5 bg-black/55 px-1.5 text-white">
                      <Palette className="size-5" aria-hidden />
                      <span className="w-full truncate text-center text-[11px] leading-4 font-medium">
                        {theme.name} · {theme.wallpapers.length}
                      </span>
                    </span>
                  )}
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
                className={cn(corner, onHover, 'top-1')}
              />
              <WhenMenu
                heading="Plays with"
                themes={theme.all}
                when={item.when}
                onChange={(when) => setWhen(index, when)}
              >
                <IconButton
                  icon={whenIcon(item.when)}
                  size="sm"
                  aria-label={`When ${title} plays`}
                  title={item.when ? `Plays with: ${whenLabel(item.when)}` : 'When it plays'}
                  className={cn(corner, item.when ? 'text-primary' : onHover, 'bottom-1')}
                />
              </WhenMenu>
            </div>
          </SortableItem>
        )
      })}
      {!items.some(({ kind }) => kind === 'theme') && (
        <button
          type="button"
          title="Plays the wallpapers of whichever theme your desktop has, and follows it when you switch"
          onClick={onAddTheme}
          className="border-muted-foreground/40 text-muted-foreground hover:bg-accent hover:text-accent-foreground focus-visible:ring-ring flex aspect-square flex-col items-center justify-center gap-1 border border-dashed p-2 text-center text-xs outline-none focus-visible:ring-2 focus-visible:ring-inset"
        >
          <Palette className="size-5" aria-hidden />
          Add desktop theme
        </button>
      )}
    </Sortable>
  )
}
