import { Download, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { BARE_BUTTON } from './bare-button'

interface WallpaperDownloadButtonProps {
  /** The wallpaper's name, for the button's accessible name. */
  title: string
  downloading: boolean
  percent?: number | null
  onClick: () => void
  size?: 'icon' | 'icon-sm'
}

/** Downloads the wallpaper of a tile, and shows how far it is. */
export function WallpaperDownloadButton({
  title,
  downloading,
  percent,
  onClick,
  size = 'icon-sm',
}: WallpaperDownloadButtonProps) {
  const label = downloading ? 'Downloading' : 'Download'
  const progress = downloading && percent ? `${percent}%` : null

  return (
    <Button
      size={progress ? 'sm' : size}
      variant="ghost"
      className={cn(BARE_BUTTON, 'gap-1 text-xs tabular-nums aria-disabled:cursor-default')}
      title={label}
      aria-label={[label, title, progress].filter(Boolean).join(' ')}
      // `disabled` would drop keyboard focus
      aria-disabled={downloading}
      onClick={() => {
        if (!downloading) onClick()
      }}
    >
      {downloading ? <Loader2 className="animate-spin" /> : <Download />}
      {progress}
    </Button>
  )
}
