import { useRef } from 'react'
import { Download, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { WallpaperAction } from './wallpaper-actions.utils'

const LABELS: Record<WallpaperAction, string> = {
  apply: 'Apply',
  applying: 'Applying',
  stop: 'Stop',
  download: 'Download',
  downloading: 'Downloading',
}

interface WallpaperTileButtonProps {
  action: WallpaperAction
  /** The wallpaper's name, for the button's accessible name. */
  title: string
  downloadPercent?: number | null
  /** The one screen Apply targets, or null for all of them. */
  targetScreen?: string | null
  onClick: () => void
}

/** The one button on a wallpaper's tile. A click on it does not reach the tile, even while it waits. */
export function WallpaperTileButton({
  action,
  title,
  downloadPercent,
  targetScreen,
  onClick,
}: WallpaperTileButtonProps) {
  const tappedUnseen = useRef(false)
  const busy = action === 'applying' || action === 'downloading'
  const percent = action === 'downloading' && downloadPercent ? `${downloadPercent}%` : null
  const label = targetScreen ? `${LABELS[action]} to ${targetScreen}` : LABELS[action]

  return (
    <Button
      size="sm"
      variant={action === 'stop' ? 'outline' : 'default'}
      className="h-7 gap-1 px-2.5 text-xs tabular-nums has-[>svg]:px-2 aria-disabled:cursor-default"
      title={label}
      aria-label={[label, title, percent].filter(Boolean).join(' ')}
      // `disabled` would let the click fall through to the tile, and drop keyboard focus
      aria-disabled={busy}
      // Beside a mouse, a touch screen can tap the button before the tile shows it: that opens the tile
      onPointerDown={({ pointerType, currentTarget }) => {
        tappedUnseen.current =
          pointerType === 'touch' && !currentTarget.checkVisibility({ opacityProperty: true })
      }}
      onClick={(event) => {
        if (tappedUnseen.current && event.detail > 0) return
        event.stopPropagation()
        if (!busy) onClick()
      }}
    >
      {busy ? (
        <Loader2 className="size-3.5 animate-spin" />
      ) : action === 'download' ? (
        <Download className="size-3.5" />
      ) : (
        LABELS[action]
      )}
      {percent}
    </Button>
  )
}
