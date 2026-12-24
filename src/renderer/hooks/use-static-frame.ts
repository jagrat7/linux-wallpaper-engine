import { useEffect, useState } from 'react'

export interface StaticFrame {
  /** A small copy of the first frame, or the source itself when no copy could be made. */
  url: string
  /** Whether the source moves, so that swapping it in plays something. */
  animated: boolean
  madeAt: number
}

const SHORT_SIDE = 512
const MAX_FRAMES = 300
const MAX_AGE_MS = 5 * 60_000
const MAX_DECODES = 2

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

async function makeFrame(src: string, signal: AbortSignal): Promise<Omit<StaticFrame, 'madeAt'>> {
  const response = await fetch(src, { signal })
  const file = await response.blob()
  return inDecodeTurn(signal, async () => {
    const decoder = new ImageDecoder({ data: file.stream(), type: file.type })
    const { image } = await decoder.decode()
    const { displayWidth, displayHeight } = image
    const scale = Math.min(1, SHORT_SIDE / Math.min(displayWidth, displayHeight))
    const small = await createImageBitmap(image, {
      resizeWidth: Math.round(displayWidth * scale),
      resizeHeight: Math.round(displayHeight * scale),
      resizeQuality: 'medium',
    })
    const animated = decoder.tracks.selectedTrack?.animated ?? false
    image.close()
    decoder.close()

    const canvas = new OffscreenCanvas(small.width, small.height)
    canvas.getContext('bitmaprenderer')?.transferFromImageBitmap(small)
    const webp = await canvas.convertToBlob({ type: 'image/webp', quality: 0.8 })
    const base64 = new Uint8Array(await webp.arrayBuffer()).toBase64()
    return { url: `data:image/webp;base64,${base64}`, animated }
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
      .catch(() => ({ url: src, animated: false }))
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
