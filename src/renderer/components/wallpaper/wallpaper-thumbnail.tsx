import { cn } from '@/lib/utils'

interface WallpaperThumbnailProps {
  /** Nothing is drawn while it is undefined; an empty one shows as a missing image. */
  src: string | undefined
  alt: string
  className?: string
  containerClassName?: string
  enableHover?: boolean
  children?: React.ReactNode
}

export function WallpaperThumbnail({
  src,
  alt,
  className,
  containerClassName,
  enableHover = false,
  children,
}: WallpaperThumbnailProps) {
  return (
    <div className={cn('relative aspect-square overflow-hidden', containerClassName)}>
      {src !== undefined && (
        <img
          src={src}
          alt={alt}
          draggable={false}
          className={cn(
            'size-full object-cover',
            enableHover && 'transition-transform duration-300 group-hover:scale-105',
            className,
          )}
        />
      )}
      {children}
    </div>
  )
}
