import { Skeleton } from '@/components/ui/skeleton'
import { wallpaperGridStyle } from '@/lib/utils'

interface WallpaperGridSkeletonProps {
  columns: number
  rows: number
}

/** Placeholders for a grid of wallpaper tiles, the size and shape of the tiles that replace them. */
export function WallpaperGridSkeleton({ columns, rows }: WallpaperGridSkeletonProps) {
  return (
    <div style={wallpaperGridStyle(columns)}>
      {Array.from({ length: columns * rows }).map((_, i) => (
        <Skeleton
          key={i}
          className="bg-muted/60 aspect-square rounded-none motion-reduce:animate-none"
        />
      ))}
    </div>
  )
}
