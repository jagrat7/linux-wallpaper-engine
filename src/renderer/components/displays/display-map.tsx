import { ListVideo, Monitor, Pause } from 'lucide-react'
import type { Display } from '@wallpaperx/contracts/display'
import type { ActiveWallpaperEntry } from '@wallpaperx/contracts/wallpaper'
import { WallpaperThumbnail } from '@/components/wallpaper/wallpaper-thumbnail'
import { mediaUrl } from '@/lib/platform'
import { cn } from '@/lib/utils'
import { layoutDisplays } from './display-layout.utils'

/** One screen on the Displays page, and what it shows. */
export interface ScreenView {
  display: Display
  /** What the UI calls it: its name, or `Window` for window mode's one window. */
  label: string
  active?: ActiveWallpaperEntry
  /** The playlist it plays. The host program rotates it, so the wallpaper showing now is not known. */
  playlist?: { id: string; name: string }
}

export const screenTitle = ({ active, playlist }: ScreenView): string =>
  playlist?.name ?? active?.title ?? 'No wallpaper'

interface DisplayMapProps {
  screens: ScreenView[]
  isSelected: (name: string) => boolean
  onSelect: (name: string) => void
}

export function DisplayMap({ screens, isSelected, onSelect }: DisplayMapProps) {
  const layout = layoutDisplays(screens.map(({ display }) => display))

  return (
    <div
      role="group"
      aria-label="Monitor layout"
      className="relative mx-auto max-w-full"
      // Taller in a taller window: cqh is the room the page has over the bottom bar
      style={{
        aspectRatio: layout.aspectRatio,
        width: `calc(max(18rem, 40cqh) * ${layout.aspectRatio})`,
      }}
    >
      {layout.screens.map(({ name, left, top, width, height }) => {
        const view = screens.find(({ display }) => display.name === name)
        if (!view) return null
        const { active, playlist, label } = view
        const selected = isSelected(name)
        return (
          <div
            key={name}
            className="absolute p-1"
            style={{
              left: `${left}%`,
              top: `${top}%`,
              width: `${width}%`,
              height: `${height}%`,
            }}
          >
            <button
              type="button"
              aria-pressed={selected}
              aria-label={`${label}, ${screenTitle(view)}${active?.paused ? ', paused' : ''}`}
              onClick={() => onSelect(name)}
              className={cn(
                'bg-secondary/50 focus-visible:ring-ring relative block size-full overflow-hidden rounded-lg border-2 transition-colors outline-none focus-visible:ring-[3px]',
                selected ? 'border-primary' : 'border-border hover:border-ring',
              )}
            >
              {active?.thumbnail ? (
                <WallpaperThumbnail
                  src={mediaUrl(active.thumbnail)}
                  alt=""
                  containerClassName="aspect-auto size-full"
                  className={cn(active.paused && 'opacity-50')}
                />
              ) : (
                <span className="flex size-full items-center justify-center">
                  <Monitor className="text-muted-foreground/50 size-8" />
                </span>
              )}
              <span className="bg-background/80 text-foreground absolute top-1.5 left-1.5 flex max-w-[calc(100%_-_0.75rem)] items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium">
                <span className="truncate">{label}</span>
                {playlist && <ListVideo className="size-3 shrink-0" />}
                {active?.paused && <Pause className="size-3 shrink-0" />}
              </span>
            </button>
          </div>
        )
      })}
    </div>
  )
}
