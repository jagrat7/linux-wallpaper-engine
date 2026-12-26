import { memo, useCallback, useState, type SyntheticEvent } from 'react'
import { cn } from '@/lib/utils'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { ErrorMessage } from '@/components/error-message'
import { useStaticFrame } from '@/hooks/use-static-frame'
import { WallpaperThumbnail } from './wallpaper-thumbnail'
import { WallpaperTileButton } from './wallpaper-tile-button'
import type { WallpaperAction } from './wallpaper-actions.utils'
import { COMPATIBILITY_CONFIG, type CompatibilityStatus } from '@wallpaperx/contracts/compatibility'
import type { Wallpaper } from '@wallpaperx/contracts/wallpaper'

export type { Wallpaper }

interface WallpaperCardProps {
  wallpaper: Wallpaper
  onClick?: (wallpaper: Wallpaper) => void
  selected?: boolean
  compatibilityStatus?: CompatibilityStatus
  showCompatibilityDot?: boolean
  /** What the tile's button does; without one there is no button. From `useWallpaperActions`. */
  action?: WallpaperAction
  downloadPercent?: number | null
  targetScreen?: string | null
  /** Why the last action on it failed. */
  error?: string | null
  onAction?: (wallpaper: Wallpaper) => void
  onClearError?: (wallpaper: Wallpaper) => void
}

/**
 * One wallpaper in a grid: its picture edge to edge, with the name and the button
 * over it while the tile is hovered or has keyboard focus, or always on a touch screen.
 * An animated picture is still until then.
 */
export const WallpaperCard = memo(function WallpaperCard({
  wallpaper,
  onClick,
  selected,
  compatibilityStatus,
  showCompatibilityDot = true,
  action,
  downloadPercent,
  targetScreen,
  error,
  onAction,
  onClearError,
}: WallpaperCardProps) {
  const still = useStaticFrame(wallpaper.thumbnail)
  const [playing, setPlaying] = useState(false)
  const updatePlaying = (event: SyntheticEvent<HTMLElement>) =>
    setPlaying(
      event.currentTarget.matches(':is(:hover, :has(:focus-visible))') &&
        !matchMedia('(prefers-reduced-motion: reduce)').matches,
    )
  // The details panel of the selected wallpaper shows the error instead
  const shownError = selected ? null : error
  const clearError = useCallback(() => onClearError?.(wallpaper), [onClearError, wallpaper])
  const pinned = Boolean(shownError) || action === 'applying' || action === 'downloading'

  return (
    <div
      className="cv-auto group bg-muted/60 relative aspect-square cursor-pointer overflow-hidden"
      onClick={() => onClick?.(wallpaper)}
      onPointerEnter={updatePlaying}
      onPointerLeave={updatePlaying}
      onFocus={updatePlaying}
      onBlur={updatePlaying}
    >
      <WallpaperThumbnail
        src={
          !wallpaper.thumbnail || (playing && still?.animated) ? wallpaper.thumbnail : still?.url
        }
        alt={wallpaper.title}
        label={wallpaper.title}
        containerClassName="size-full"
        enableHover={true}
      >
        <button
          type="button"
          aria-label={wallpaper.title}
          aria-pressed={selected}
          className="peer/open absolute inset-0 cursor-pointer outline-none"
        />

        <div
          className={cn(
            'from-background/95 via-background/70 absolute inset-x-0 bottom-0 bg-gradient-to-t to-transparent p-2 pt-8 opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-has-focus-visible:opacity-100 motion-reduce:transition-none [@media(hover:none)]:opacity-100',
            pinned && 'opacity-100',
            shownError && 'bg-background/80 pt-2',
          )}
        >
          {shownError && <ErrorMessage compact message={shownError} setMessage={clearError} />}
          <div className="flex h-7 items-center gap-2">
            <h3
              dir="auto"
              title={wallpaper.title}
              className="min-w-0 flex-1 truncate text-[13px] font-semibold"
            >
              {wallpaper.title}
            </h3>
            {action && (
              <WallpaperTileButton
                action={action}
                title={wallpaper.title}
                downloadPercent={downloadPercent}
                targetScreen={targetScreen}
                onClick={() => onAction?.(wallpaper)}
              />
            )}
          </div>
        </div>

        {showCompatibilityDot && compatibilityStatus && compatibilityStatus !== 'unknown' && (
          <Tooltip>
            <TooltipTrigger asChild>
              <div
                className={cn(
                  // Black in every theme: the ring sits on the picture, which may be bright
                  'absolute top-2.5 right-2.5 size-2 rounded-full ring-2 ring-black/50',
                  COMPATIBILITY_CONFIG[compatibilityStatus].bgColor,
                )}
              />
            </TooltipTrigger>
            <TooltipContent side="top" className="text-xs">
              {COMPATIBILITY_CONFIG[compatibilityStatus].label}
            </TooltipContent>
          </Tooltip>
        )}

        {/* Inside the tile and over the picture: an outer ring would be cut off, or covered by the next tile */}
        <div
          className={cn(
            'pointer-events-none absolute inset-0 peer-focus-visible/open:shadow-[inset_0_0_0_3px_var(--ring),inset_0_0_0_5px_var(--background)]',
            selected &&
              'shadow-[inset_0_0_0_3px_var(--primary),inset_0_0_0_5px_var(--background)] peer-focus-visible/open:shadow-[inset_0_0_0_3px_var(--primary),inset_0_0_0_5px_var(--background),inset_0_0_0_7px_var(--ring)]',
          )}
        />
      </WallpaperThumbnail>
    </div>
  )
})
