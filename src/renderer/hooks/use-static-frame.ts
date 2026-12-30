import { useEffect, useState } from 'react'

export interface StaticFrame {
  /** A small copy of the first frame, or the source itself when no copy could be made. */
  url: string
  /** Whether the source moves, so that swapping it in plays something. */
  animated: boolean
  /** An even smaller copy, for reading its colours. Null when the source could not be read. */
  pixels: ImageData | null
  madeAt: number
}

const SHORT_SIDE = 512
const SAMPLE_LONG_SIDE = 64
const MAX_FRAMES = 300
const MAX_AGE_MS = 5 * 60_000
const MAX_DECODES = 4

const frames = new Map<string, StaticFrame>()

let decoding = 0
const waiting: (() => void)[] = []

async function inDecodeTurn<T>(signal: AbortSignal, decode: () => Promise<T>): Promise<T> {
  if (decoding === MAX_DECODES) await new Promise<void>((resolve) => waiting.push(resolve))
  else decoding += 1
  try {
    signal.throwIfAborted()
    return await decode()
  } finally {
    const next = waiting.shift()
    if (next) next()
    else decoding -= 1
  }
}

function samplePixels(picture: OffscreenCanvas): ImageData | null {
  const scale = SAMPLE_LONG_SIDE / Math.max(picture.width, picture.height)
  const [width, height] = [picture.width, picture.height].map((side) =>
    Math.max(1, Math.round(side * scale)),
  )
  const context = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true })
  if (!context) return null
  context.imageSmoothingQuality = 'high'
  context.drawImage(picture, 0, 0, width, height)
  return context.getImageData(0, 0, width, height)
}

async function makeFrame(src: string, signal: AbortSignal): Promise<Omit<StaticFrame, 'madeAt'>> {
  const response = await fetch(src, { signal })
  const file = await response.blob()
  return inDecodeTurn(signal, async () => {
    const decoder = new ImageDecoder({
      data: file.stream(),
      type: file.type,
      // Lets a large JPEG decode at a fraction of its size
      desiredWidth: 1280,
      desiredHeight: 1280,
    })
    try {
      const { image } = await decoder.decode()
      const scale = Math.min(1, SHORT_SIDE / Math.min(image.displayWidth, image.displayHeight))
      const canvas = new OffscreenCanvas(image.displayWidth * scale, image.displayHeight * scale)
      const context = canvas.getContext('2d')
      if (!context) throw new Error('No 2D canvas')
      context.imageSmoothingQuality = 'medium'
      context.drawImage(image, 0, 0, canvas.width, canvas.height)
      const animated = decoder.tracks.selectedTrack?.animated ?? false
      image.close()

      const webp = await canvas.convertToBlob({ type: 'image/webp', quality: 0.8 })
      const base64 = new Uint8Array(await webp.arrayBuffer()).toBase64()
      return {
        url: `data:image/webp;base64,${base64}`,
        animated,
        pixels: samplePixels(canvas),
      }
    } finally {
      decoder.close()
    }
  })
}

function remember(src: string, frame: StaticFrame) {
  frames.delete(src)
  frames.set(src, frame)
  const [oldest] = frames.keys()
  if (frames.size > MAX_FRAMES) frames.delete(oldest)
}

/**
 * A small still of the image at `src`, shared by every caller. Null until the
 * first one is made; after that the last still is held while the next one loads.
 */
export function useStaticFrame(src: string | null): StaticFrame | null {
  // undefined while the frame for src is still loading
  const current = src ? frames.get(src) : null
  // The last resolved frame, held while the next one loads so the background crossfades
  const [frame, setFrame] = useState<StaticFrame | null>(current ?? null)
  if (current !== undefined && current !== frame) setFrame(current)

  useEffect(() => {
    if (!src) return undefined
    const known = frames.get(src)
    if (known && Date.now() - known.madeAt < MAX_AGE_MS) return undefined

    const controller = new AbortController()
    void makeFrame(src, controller.signal)
      .catch(() => ({ url: src, animated: false, pixels: null }))
      .then((made) => {
        if (controller.signal.aborted) return
        const next = { ...made, madeAt: Date.now() }
        remember(src, next)
        setFrame(next)
      })
    return () => controller.abort()
  }, [src])

  return frame
}
