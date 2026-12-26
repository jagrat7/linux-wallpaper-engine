import { useEffect, useMemo, useState } from 'react'
import { useAtom } from '@effect/atom-react'
import { wallpaperColorsAtom } from '@/contexts/atoms/search-atoms'
import type { WallpaperColor } from '@wallpaperx/contracts/color'
import { mainColor } from '@wallpaperx/contracts/utils/main-color'
import type { Wallpaper } from '@wallpaperx/contracts/wallpaper'

const SAMPLE_SIZE = 24
// Few enough to keep the page smooth while a library of large previews is decoded
const BATCH_SIZE = 8

/** Where a wallpaper's colour is remembered. The file size is in it so an updated wallpaper is read again. */
export const wallpaperColorKey = (wallpaper: Pick<Wallpaper, 'thumbnail' | 'fileSize'>) =>
  `${wallpaper.thumbnail}|${wallpaper.fileSize}`

/** The main colour of the picture at `src`; undefined when it cannot be read. */
async function readColor(src: string): Promise<WallpaperColor | undefined> {
  try {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.src = src
    await img.decode()
    const canvas = document.createElement('canvas')
    canvas.width = SAMPLE_SIZE
    canvas.height = SAMPLE_SIZE
    const context = canvas.getContext('2d', { willReadFrequently: true })
    if (!context) return undefined
    context.imageSmoothingQuality = 'high'
    context.drawImage(img, 0, 0, SAMPLE_SIZE, SAMPLE_SIZE)
    return mainColor(context.getImageData(0, 0, SAMPLE_SIZE, SAMPLE_SIZE).data)
  } catch {
    return undefined
  }
}

/**
 * Each wallpaper's main colour, by `wallpaperColorKey`. Nothing is read until
 * `enabled`; then the colours arrive in batches, and are kept for the next launch.
 */
export function useWallpaperColors(wallpapers: Wallpaper[], enabled: boolean) {
  const [colors, setColors] = useAtom(wallpaperColorsAtom)
  // The library whose previews were all tried, so one that cannot be read is not waited for
  const [triedFor, setTriedFor] = useState<Wallpaper[] | null>(null)
  const missing = useMemo(
    () => wallpapers.filter((w) => w.thumbnail && !(wallpaperColorKey(w) in colors)),
    [wallpapers, colors],
  )
  const isReadingColors = enabled && triedFor !== wallpapers && missing.length > 0

  useEffect(() => {
    if (!isReadingColors) return undefined
    let cancelled = false
    void (async () => {
      // `missing` shrinks as batches land, which restarts this for the rest
      const batches = Array.from({ length: Math.ceil(missing.length / BATCH_SIZE) }, (_, index) =>
        missing.slice(index * BATCH_SIZE, (index + 1) * BATCH_SIZE),
      )
      for (const batch of batches) {
        const read = await Promise.all(
          batch.map(async (w) => [wallpaperColorKey(w), await readColor(w.thumbnail)] as const),
        )
        if (cancelled) return
        const found = read.flatMap(([key, color]) => (color ? [[key, color] as const] : []))
        if (found.length > 0) {
          setColors((previous) => ({ ...previous, ...Object.fromEntries(found) }))
          return
        }
      }
      setTriedFor(wallpapers)
    })()
    return () => {
      cancelled = true
    }
  }, [isReadingColors, missing, wallpapers, setColors])

  return { colors, isReadingColors }
}
