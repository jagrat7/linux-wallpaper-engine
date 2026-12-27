import { useRef } from 'react'
import { Loader2 } from 'lucide-react'
import { makerPreviewUrl } from '@wallpaperx/contracts/maker'
import { usePreviewStream } from '@/hooks/use-preview-stream'
import { cn } from '@/lib/utils'

/** The selected preset plays in its own renderer so browsing cannot change the edited scene. */
export function PresetPreview({ id, preset }: { id: string; preset: string }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const live = usePreviewStream(
    canvas,
    makerPreviewUrl(id, 0) + '&preset=' + encodeURIComponent(preset),
  )
  return (
    <div className="bg-muted relative flex aspect-video items-center justify-center overflow-hidden rounded-md">
      {live.starting && <Loader2 aria-label="Loading preset" className="size-5 animate-spin" />}
      {live.error && (
        <p role="status" className="text-muted-foreground text-xs">
          Preview unavailable
        </p>
      )}
      <canvas
        ref={canvas}
        className={cn('absolute inset-0 size-full', !live.showing && 'invisible')}
        aria-label="Particle preview"
        onPointerMove={(event) => {
          const rect = event.currentTarget.getBoundingClientRect()
          live.setPointer(
            (event.clientX - rect.left) / rect.width,
            (event.clientY - rect.top) / rect.height,
            (event.buttons & 3) | 4,
          )
        }}
        onPointerLeave={() => live.setPointer(0.5, 0.5, 0)}
      />
    </div>
  )
}
