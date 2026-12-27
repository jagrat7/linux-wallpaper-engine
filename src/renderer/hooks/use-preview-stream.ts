import { useEffect, useEffectEvent, useRef, useState, type RefObject } from 'react'
import {
  MAKER_POINTER_SAMPLE_BYTES,
  MAKER_PREVIEW_FPS,
  type MakerDocument,
} from '@wallpaperx/contracts/maker'
import { frameSplitter } from '@/lib/frame-stream'

interface PreviewStream {
  /** The canvas holds a frame, from this stream or the one before it. */
  showing: boolean
  /** This stream has not drawn its first frame yet. */
  starting: boolean
  /** Why this stream stopped early. */
  error: string | null
  /** Report a position relative to the drawn scene, with a mouse button mask. */
  setPointer: (x: number, y: number, buttons: number) => void
}

/**
 * Plays the live preview at `url` (`maker-preview://`) on `canvasRef`: the renderer's raw
 * frames, drawn as they arrive. Reading stops while the window is hidden or the canvas is off
 * screen, and a renderer whose frames are not read waits without drawing. A new `url` (after a
 * save) or unmounting cancels the fetch, which stops the renderer. The canvas keeps the last
 * frame until the next stream draws over it. A `draft` plays instead of the saved project.
 */
export function usePreviewStream(
  canvasRef: RefObject<HTMLCanvasElement | null>,
  url: string | null,
  draft?: MakerDocument,
  onStats?: (stats: { width: number; height: number; fps: number }) => void,
): PreviewStream {
  const report = useEffectEvent((width: number, height: number, fps: number) =>
    onStats?.({ width, height, fps }),
  )
  const [drawn, setDrawn] = useState<{ url: string | null; any: boolean }>({
    url: null,
    any: false,
  })
  const [failure, setFailure] = useState<{ url: string; error: string } | null>(null)
  const pointer = useRef({
    latest: null as Uint8Array<ArrayBuffer> | null,
    edges: [] as Uint8Array<ArrayBuffer>[],
    send: () => {},
  })

  const setPointer = (x: number, y: number, buttons: number) => {
    const sample = new Uint8Array(MAKER_POINTER_SAMPLE_BYTES)
    const view = new DataView(sample.buffer)
    view.setUint16(0, Math.round(x * 65535))
    view.setUint16(2, Math.round(y * 65535))
    sample[4] = buttons
    const { latest, edges } = pointer.current
    if (((latest?.[4] ?? 0) & 3) !== (buttons & 3)) {
      if (edges.length >= 8) edges.splice(0, 2)
      edges.push(sample)
    }
    pointer.current.latest = sample
    pointer.current.send()
  }

  useEffect(() => {
    const canvas = canvasRef.current
    const context = canvas?.getContext('2d')
    if (!url || !canvas || !context) return undefined

    const controller = new AbortController()
    const { signal } = controller
    const input = pointer.current
    const session = `${url}&session=${crypto.randomUUID()}`
    let onScreen = true
    let wake: (() => void) | null = null
    // A window nobody sees, on another Wayland workspace too, gets no paints. One paint may cover a
    // few frames, so the preview catches up after a pause and keeps up on a slow display
    let unpainted = 0
    const visible = () => onScreen && unpainted < 6
    const maybeWake = () => {
      if (!visible() && !signal.aborted) return
      wake?.()
      wake = null
    }
    const observer = new IntersectionObserver(([entry]) => {
      onScreen = entry?.isIntersecting ?? true
      maybeWake()
    })
    observer.observe(canvas)
    signal.addEventListener('abort', maybeWake)

    let first = true
    let frames = 0
    let since = performance.now()
    const push = frameSplitter((frame) => {
      if (canvas.width !== frame.width) canvas.width = frame.width
      if (canvas.height !== frame.height) canvas.height = frame.height
      context.putImageData(new ImageData(frame.pixels, frame.width, frame.height), 0, 0)
      if (first) {
        first = false
        setDrawn({ url, any: true })
      }
      const now = performance.now()
      frames++
      if (now - since >= 1000) {
        report(frame.width, frame.height, Math.round((frames * 1000) / (now - since)))
        since = now
        frames = 0
      }
      unpainted += 1
      if (unpainted > 1) return
      requestAnimationFrame(() => {
        unpainted = 0
        maybeWake()
      })
    })

    let sent: Uint8Array | null = null
    let sending = false
    const sendPointer = async () => {
      if (sending) return
      sending = true
      while (!signal.aborted) {
        const sample = input.edges.shift() ?? input.latest
        if (sample === sent) break
        sent = sample
        await fetch(session, { method: 'POST', body: sample, signal }).catch(() => undefined)
        await new Promise((resolve) => setTimeout(resolve, 1000 / MAKER_PREVIEW_FPS))
      }
      sending = false
    }

    const play = async () => {
      const response = await fetch(draft ? `${session}&draft` : session, {
        signal,
        cache: 'no-store',
        ...(draft && { method: 'POST', body: JSON.stringify(draft) }),
      })
      if (!response.ok || !response.body) throw new Error(await response.text())
      const reader = response.body.getReader()
      input.send = () => void sendPointer()
      input.send()
      for (;;) {
        if (!visible()) await new Promise<void>((resolve) => (wake = resolve))
        const { done, value } = await reader.read()
        // The renderer stopping on its own leaves a frozen frame, so it counts as a failure
        if (done) throw new Error('The live preview stopped')
        push(value)
      }
    }
    play().catch((error: unknown) => {
      if (signal.aborted) return
      controller.abort()
      setFailure({
        url,
        error: error instanceof Error && error.message ? error.message : 'The live preview stopped',
      })
    })

    return () => {
      controller.abort()
      observer.disconnect()
      input.edges.length = 0
    }
  }, [canvasRef, url, draft])

  const error = failure && failure.url === url ? failure.error : null
  return {
    showing: drawn.any && error === null,
    starting: url !== null && drawn.url !== url && error === null,
    error,
    setPointer,
  }
}
