import { useEffect, useEffectEvent, useRef, useState, type PointerEvent } from 'react'
import type { MakerDocument } from '@wallpaperx/contracts/maker'
import { layerBox, layerPoint, sceneZoom, unzoomPoint, type PictureLayer } from '@/lib/maker'
import {
  blankMask,
  maskImage,
  maskValue,
  startStroke,
  type Brush,
  type Mask,
  type MaskArea,
} from '@/lib/mask-brush'
import { cn } from '@/lib/utils'
import { asPercent } from './layer-overlay'

interface MaskPainterProps {
  document: MakerDocument
  /** The picture as the preview draws it; see `placedPicture`. */
  layer: PictureLayer
  /** The texture in the effect's mask slot; empty while the effect has no mask. */
  texture: string
  brush: Brush
  /** Tints the picture where the mask lets the effect through. */
  showMask: boolean
  /** Takes the mask's value where the next click lands, instead of that click painting. */
  onPick?: (value: number) => void
  /** A texture's picture as a data URL, or null when it cannot be read. */
  readTexture: (texture: string) => Promise<string | null>
  /**
   * Saves the mask as a new texture, after any stroke before it. `accept` is told its name, or null
   * when it could not be saved, and says whether it goes in the slot.
   */
  saveStroke: (png: Promise<Blob | null>, accept: (texture: string | null) => boolean) => void
}

const wholeMask = ({ width, height }: Mask): MaskArea => ({ x: 0, y: 0, width, height })

const canvasOf = ({ width, height }: Pick<Mask, 'width' | 'height'>) => {
  const canvas = window.document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  return { canvas, context: canvas.getContext('2d', { willReadFrequently: true }) }
}

const encodeMask = (mask: Mask): Promise<Blob | null> => {
  const { canvas, context } = canvasOf(mask)
  context?.putImageData(maskImage(mask, wholeMask(mask)), 0, 0)
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))
}

/** A texture's picture as a mask for a picture of `size`, stretched over it as effects do. */
async function decodeMask(source: string, size: readonly [number, number]): Promise<Mask> {
  const image = new Image()
  image.src = source
  await image.decode()
  const mask = blankMask(size)
  const { context } = canvasOf(mask)
  if (!context) return mask
  context.drawImage(image, 0, 0, mask.width, mask.height)
  const { data } = context.getImageData(0, 0, mask.width, mask.height)
  return { ...mask, pixels: mask.pixels.map((_, pixel) => data[pixel * 4]) }
}

/**
 * Lies over the preview while an effect's mask is painted: a drag strokes the brush over the
 * picture, wherever it is moved, scaled or turned. Each stroke is saved as it ends and is one undo
 * step. Without a mask an effect is everywhere, so painting first starts from nowhere, and any
 * other mode from everywhere.
 */
export function MaskPainter({
  document,
  layer,
  texture,
  brush,
  showMask,
  onPick,
  readTexture,
  saveStroke,
}: MaskPainterProps) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const ring = useRef<HTMLDivElement>(null)
  const mask = useRef<Mask | null>(null)
  const stroke = useRef<ReturnType<typeof startStroke> | null>(null)
  // The texture the canvas shows, and which load of one it came from: a stroke whose mask was
  // replaced while it was being saved, as by an undo, is dropped
  const shown = useRef<string | null>(null)
  const load = useRef(0)
  const [loading, setLoading] = useState(true)
  const box = layerBox(layer, document)

  const draw = (area?: MaskArea) => {
    const context = canvas.current?.getContext('2d')
    if (!canvas.current || !context) return
    const current = mask.current
    if (!area) {
      canvas.current.width = current?.width ?? 1
      canvas.current.height = current?.height ?? 1
    }
    const changed = area ?? (current && wholeMask(current))
    if (!current || !changed?.width || !changed.height) return
    context.putImageData(maskImage(current, changed, true), changed.x, changed.y)
  }

  const show = async (next: string) => {
    const id = ++load.current
    shown.current = next
    stroke.current = null
    setLoading(true)
    const source = next ? await readTexture(next) : null
    const loaded = source ? await decodeMask(source, layer.size).catch(() => null) : null
    if (id !== load.current) return
    mask.current = loaded
    draw()
    // A picture that cannot be read is left alone, rather than painted over
    setLoading(Boolean(next) && !loaded)
  }

  const showTexture = useEffectEvent((next: string) => {
    if (next !== shown.current) void show(next)
  })
  useEffect(() => showTexture(texture), [texture])

  // A pointer position on the picture, in canvas pixels from its middle along its own axes
  const pointOn = (event: { clientX: number; clientY: number }, overlay: Element) => {
    const rect = overlay.getBoundingClientRect()
    const [x, y] = unzoomPoint(
      document,
      ((event.clientX - rect.left) / rect.width) * document.width,
      ((event.clientY - rect.top) / rect.height) * document.height,
    )
    return layerPoint(layer, x, y)
  }

  const moveRing = (event: PointerEvent<HTMLDivElement>) => {
    if (!ring.current) return
    const rect = event.currentTarget.getBoundingClientRect()
    ring.current.style.left = `${((event.clientX - rect.left) / rect.width) * 100}%`
    ring.current.style.top = `${((event.clientY - rect.top) / rect.height) * 100}%`
    ring.current.style.visibility = 'visible'
  }

  return (
    <div
      className={cn(
        '[container-type:size] absolute inset-0 touch-none overflow-hidden select-none',
        loading ? 'cursor-progress' : onPick ? 'cursor-pointer' : 'cursor-crosshair',
      )}
      onPointerDown={(event) => {
        if (event.button !== 0 || loading) return
        if (onPick) {
          const point = pointOn(event, event.currentTarget)
          const value = mask.current ? maskValue(mask.current, [box.width, box.height], point) : 255
          if (value !== null) onPick(value)
          return
        }
        event.currentTarget.setPointerCapture(event.pointerId)
        if (!mask.current) {
          mask.current = blankMask(layer.size, brush.mode === 'paint' ? 0 : 255)
          draw()
        }
        stroke.current = startStroke(mask.current, brush, [box.width, box.height])
        draw(stroke.current(pointOn(event, event.currentTarget)))
      }}
      onPointerMove={(event) => {
        moveRing(event)
        if (!stroke.current) return
        // Every position since the last frame, so a fast curve does not turn into straight lines
        for (const moved of event.nativeEvent.getCoalescedEvents()) {
          draw(stroke.current(pointOn(moved, event.currentTarget)))
        }
      }}
      onLostPointerCapture={() => {
        if (!stroke.current || !mask.current) return
        stroke.current = null
        const id = load.current
        saveStroke(encodeMask(mask.current), (saved) => {
          if (id !== load.current) return false
          if (saved) shown.current = saved
          else void show(shown.current ?? '')
          return saved !== null
        })
      }}
      onPointerLeave={() => {
        if (ring.current) ring.current.style.visibility = 'hidden'
      }}
    >
      <canvas
        ref={canvas}
        aria-label="Painted mask"
        className={cn('pointer-events-none absolute', !showMask && 'invisible')}
        style={asPercent(box, document)}
      />
      <div
        ref={ring}
        className={cn(
          'pointer-events-none invisible absolute aspect-square -translate-1/2 rounded-full border border-white shadow-[0_0_0_1px_rgb(0_0_0/0.6)]',
          onPick && 'opacity-0',
        )}
        style={{ width: `${((brush.size * sceneZoom(document)) / document.width) * 100}%` }}
      />
    </div>
  )
}
