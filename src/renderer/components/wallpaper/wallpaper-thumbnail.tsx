import { useState } from 'react'
import { ImageOff } from 'lucide-react'
import { cn } from '@/lib/utils'

interface WallpaperThumbnailProps {
  /** Nothing is drawn while it is undefined; an empty one shows as a missing image. */
  src: string | undefined
  alt: string
  className?: string
  containerClassName?: string
  enableHover?: boolean
  /** Shown in place of a picture that is missing or does not load. */
  label?: string
  children?: React.ReactNode
}

export function WallpaperThumbnail({
  src,
  alt,
  className,
  containerClassName,
  enableHover = false,
  label,
  children,
}: WallpaperThumbnailProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null)

  return (
    <div className={cn('relative aspect-square overflow-hidden', containerClassName)}>
      {src === '' || (src !== undefined && src === failedSrc) ? (
        <div className="text-muted-foreground flex size-full flex-col items-center justify-center gap-2 p-3 text-center">
          <ImageOff className="size-6 shrink-0 opacity-60" aria-hidden />
          {label && (
            // The tile's own name takes over on hover, focus and touch
            <span
              aria-hidden
              dir="auto"
              className="line-clamp-3 max-w-full text-xs break-words group-hover:invisible group-has-focus-visible:invisible [@media(hover:none)]:invisible"
            >
              {label}
            </span>
          )}
        </div>
      ) : src === undefined ? null : (
        <img
          src={src}
          alt={alt}
          draggable={false}
          onError={() => setFailedSrc(src)}
          className={cn(
            'size-full object-cover',
            enableHover &&
              'motion-safe:transition-transform motion-safe:duration-300 motion-safe:group-hover:scale-105',
            className,
          )}
        />
      )}
      {children}
    </div>
  )
}
