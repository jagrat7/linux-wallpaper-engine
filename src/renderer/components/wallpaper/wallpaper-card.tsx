import { memo, useCallback, useState, type SyntheticEvent } from 'react'
import { Info, Settings } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { ErrorMessage } from '@/components/error-message'
import { useStaticFrame } from '@/hooks/use-static-frame'
import { BARE_BUTTON } from './bare-button'
import { PlayButton } from './play-button'
import { TileControls } from './tile-controls'
import { WallpaperThumbnail } from './wallpaper-thumbnail'
import { WallpaperDownloadButton } from './wallpaper-download-button'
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
  /** Its folder or file, once it is on disk. */
  path?: string | null
  activeScreens?: string[]
  /** Why the last action on it failed. */
  error?: string | null
  onApply?: (wallpaper: Wallpaper, screen?: string) => Promise<void>
  onStop?: (screen?: string | string[]) => Promise<void>
  onDownload?: (wallpaper: Wallpaper) => void
  onClearError?: (wallpaper: Wallpaper) => void
  /** Opens its settings; without it there is no gear. */
  onSettings?: (wallpaper: Wallpaper) => void
}

/**
 * One wallpaper in a grid: its picture edge to edge, with its buttons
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
  path,
  activeScreens,
  error,
  onApply,
  onStop,
  onDownload,
  onClearError,
  onSettings,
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
  const open = () => onClick?.(wallpaper)
  const settingsLabel = path ? 'Settings' : 'Details'
  const pinned = Boolean(shownError) || action === 'applying' || action === 'downloading'

  return (
    <div
      className="cv-auto group bg-muted/60 relative aspect-square cursor-pointer overflow-hidden"
      onClick={open}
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
          title={wallpaper.title}
          aria-pressed={selected}
          className="peer/open absolute inset-0 cursor-pointer outline-none"
        />

        <h3 className="sr-only">{wallpaper.title}</h3>

        <div className="pointer-events-none absolute inset-x-1 bottom-1 flex flex-col items-center gap-2 in-[[inert]]:hidden">
          {shownError && (
            <div className="bg-background/80 pointer-events-auto w-full rounded-lg p-2 pb-1">
              <ErrorMessage compact message={shownError} setMessage={clearError} />
            </div>
          )}
          {(action || onSettings) && (
            <TileControls pinned={pinned} onOpen={open} className="flex gap-1">
              {onSettings && (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className={BARE_BUTTON}
                  title={settingsLabel}
                  aria-label={`${settingsLabel} of ${wallpaper.title}`}
                  onClick={() => onSettings(wallpaper)}
                >
                  {path ? <Settings /> : <Info />}
                </Button>
              )}
              {!action ? null : path && onApply ? (
                <PlayButton
                  size="icon-sm"
                  title={wallpaper.title}
                  path={path}
                  onApply={(screen) => onApply(wallpaper, screen)}
                  onStop={onStop}
                  isApplying={action === 'applying'}
                  activeScreens={activeScreens}
                />
              ) : (
                <WallpaperDownloadButton
                  title={wallpaper.title}
                  downloading={action === 'downloading'}
                  percent={downloadPercent}
                  onClick={() => onDownload?.(wallpaper)}
                />
              )}
            </TileControls>
          )}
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
