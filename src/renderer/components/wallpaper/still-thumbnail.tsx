import type { ComponentProps } from 'react'
import { useStaticFrame } from '@/hooks/use-static-frame'
import { WallpaperThumbnail } from './wallpaper-thumbnail'

/** A wallpaper's picture that never moves, even when its preview is animated. */
export function StillThumbnail({
  src,
  ...props
}: ComponentProps<typeof WallpaperThumbnail> & { src: string }) {
  const still = useStaticFrame(src || null)
  return <WallpaperThumbnail src={src && still?.url} {...props} />
}
