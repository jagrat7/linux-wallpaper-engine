import { useAtomSet, useAtomValue } from '@effect/atom-react'
import { useEffect, useMemo } from 'react'
import { useWallpaperBackground } from '@/contexts/wallpaper-background-context'
import {
  pageBackgroundAtom,
  wallpaperBackgroundPaintedAtom,
} from '@/contexts/atoms/wallpaper-background-atoms'
import { useStaticFrame } from '@/hooks/use-static-frame'
import { PAGE_VEIL, WALLPAPER_OPACITY, pageLimit, readableAlpha } from '@/lib/readable-theme'
import type { Color } from '@/lib/contrast'
import { AnimatePresence, motion } from 'framer-motion'

const backgroundOverlay = (
  <div className="bg-background absolute inset-0" style={{ opacity: PAGE_VEIL }} />
)

/** The picture, small, with each pixel only as strong as the page's text allows. */
function toneDown(pixels: ImageData, page: Color): string | null {
  const canvas = document.createElement('canvas')
  canvas.width = pixels.width
  canvas.height = pixels.height
  const picture = new ImageData(new Uint8ClampedArray(pixels.data), pixels.width, pixels.height)
  readableAlpha(page, pixels.data).forEach((alpha, index) => {
    picture.data[index * 4 + 3] = alpha
  })
  const context = canvas.getContext('2d')
  if (!context) return null
  context.putImageData(picture, 0, 0)
  return canvas.toDataURL()
}

export function WallpaperBackground() {
  const { backgroundUrl } = useWallpaperBackground()
  const frame = useStaticFrame(backgroundUrl)
  const page = useAtomValue(pageBackgroundAtom)
  // A picture that could not be read is drawn as it is, and only the limit keeps it readable
  const staticUrl = useMemo(
    () => (frame?.pixels && page ? toneDown(frame.pixels, page) : null) ?? frame?.url ?? null,
    [frame, page],
  )
  const limit = page && pageLimit(page)
  const setPainted = useAtomSet(wallpaperBackgroundPaintedAtom)

  // Keep surfaces stable through the fade-out. Removing their glass while the
  // background is still visible makes the whole page flash opaque on close.
  useEffect(() => {
    if (staticUrl !== null) setPainted(true)
  }, [staticUrl, setPainted])

  useEffect(() => () => setPainted(false), [setPainted])

  return (
    <div className="bg-background pointer-events-none absolute inset-0 isolate z-0 overflow-hidden">
      <AnimatePresence
        mode="popLayout"
        onExitComplete={() => {
          if (staticUrl === null) setPainted(false)
        }}
      >
        {staticUrl && (
          <motion.img
            key={staticUrl}
            src={staticUrl}
            alt=""
            // Avoid the compositor flash seen when native opacity effects finish.
            // A custom property keeps this fade in Motion's JavaScript frame loop.
            style={{ opacity: 'var(--background-opacity)' }}
            initial={{ '--background-opacity': 0 }}
            animate={{ '--background-opacity': WALLPAPER_OPACITY }}
            exit={{ '--background-opacity': 0 }}
            transition={{ duration: 0.6, ease: 'easeInOut' }}
            className="absolute inset-0 size-full scale-110 object-cover blur-2xl saturate-[0.5]"
          />
        )}
      </AnimatePresence>
      {backgroundOverlay}
      {limit && (
        <div
          className="absolute inset-0"
          style={{ backgroundColor: limit.color, mixBlendMode: limit.blend }}
        />
      )}
    </div>
  )
}
