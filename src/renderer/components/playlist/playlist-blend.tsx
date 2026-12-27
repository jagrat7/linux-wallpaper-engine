import { StillThumbnail } from '@/components/wallpaper/still-thumbnail'
import { mediaUrl } from '@/lib/platform'
import { pickEvenly } from '@/lib/utils'

const MAX_LAYERS = 16

/** Every picture laid over the last, each as strong as the others. */
export function PlaylistBlend({ thumbnails }: { thumbnails: string[] }) {
  return (
    <div
      aria-hidden
      className="absolute inset-0 [filter:brightness(.62)_saturate(1.5)_contrast(1.15)]"
    >
      {pickEvenly(thumbnails.filter(Boolean), MAX_LAYERS).map((thumbnail, index) => (
        <div
          key={`${index}:${thumbnail}`}
          style={{ opacity: 1 / (index + 1) }}
          className="absolute inset-0"
        >
          <StillThumbnail src={mediaUrl(thumbnail)} alt="" />
        </div>
      ))}
      <div className="absolute inset-0 bg-linear-to-b from-black/67 via-transparent via-55% to-black/53" />
    </div>
  )
}
