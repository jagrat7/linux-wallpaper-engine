import { useEffect, useEffectEvent, useRef, useState, type PointerEvent } from 'react'
import type { MakerDocument, MakerPaint } from '@wallpaperx/contracts/maker'
import {
  directionOnBox,
  layerBox,
  pointOnBox,
  sceneZoom,
  unzoomPoint,
  type PictureLayer,
} from '@/lib/maker'
import {
  blankMask,
  flowDirection,
  maskFrom,
  maskImage,
  maskValue,
  startStroke,
  type Brush,
  type Mask,
  type MaskArea,
} from '@/lib/mask-brush'
import { cn } from '@/lib/utils'
import type { MakerCameraPose } from '@wallpaperx/contracts/maker-space'
import { useAltKey } from '@/hooks/use-alt-key'
import { spacePlane } from '@/lib/maker-space'
import { asPercent } from './layer-overlay'

interface MaskPainterProps {
  document: MakerDocument
  /** What the slot's texture holds. */
  paint: MakerPaint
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
async function decodeMask(
  source: string,
  size: readonly [number, number],
  paint: MakerPaint,
): Promise<Mask> {
  const image = new Image()
  image.src = source
  await image.decode()
  const mask = blankMask(size, paint)
  const { context } = canvasOf(mask)
  if (!context) return mask
  context.drawImage(image, 0, 0, mask.width, mask.height)
  return maskFrom(mask, context.getImageData(0, 0, mask.width, mask.height).data)
}

/** Draws which way a flow map moves the picture, as arrows that grow with its speed. */
function drawFlow(context: CanvasRenderingContext2D, mask: Mask) {
  const { width, height } = mask
  const spacing = Math.max(8, Math.max(width, height) / 40)
  context.clearRect(0, 0, width, height)
  context.beginPath()
  for (let y = spacing / 2; y < height; y += spacing) {
    for (let x = spacing / 2; x < width; x += spacing) {
      const [flowX, flowY] = flowDirection(mask, Math.floor(x), Math.floor(y))
      const speed = Math.hypot(flowX, flowY)
      if (speed < 0.05) continue
      // Even a slow flow's arrow is long enough to read
      const reach = (spacing * (0.2 + 0.25 * Math.min(1, speed))) / speed
      const [reachX, reachY] = [flowX * reach, flowY * reach]
      const [tipX, tipY] = [x + reachX, y + reachY]
      context.moveTo(x - reachX, y - reachY)
      context.lineTo(tipX, tipY)
      context.moveTo(tipX - (reachX + reachY) * 0.6, tipY - (reachY - reachX) * 0.6)
      context.lineTo(tipX, tipY)
      context.lineTo(tipX - (reachX - reachY) * 0.6, tipY - (reachY + reachX) * 0.6)
    }
  }
  context.lineCap = 'round'
  for (const [color, share] of [
    ['rgb(0 0 0 / 0.6)', 0.16],
    ['white', 0.07],
  ] as const) {
    context.strokeStyle = color
    context.lineWidth = spacing * share
    context.stroke()
  }
}

/**
 * Lies over the preview while an effect's texture is painted: a drag strokes the brush over the
 * picture, wherever it is moved, scaled or turned. Each stroke is saved as it ends and is one undo
 * step. Without a mask an effect is everywhere, so painting one first starts from nowhere, and any
 * other mode from everywhere.
 */
export function MaskPainter({
  document,
  paint,
  layer,
  texture,
  brush,
  showMask,
  onPick,
  readTexture,
  saveStroke,
  view,
}: MaskPainterProps & { view?: MakerCameraPose }) {
  const looking = useAltKey(view !== undefined)
  const canvas = useRef<HTMLCanvasElement>(null)
  const ring = useRef<HTMLDivElement>(null)
  const mask = useRef<Mask | null>(null)
  // The slot was empty when the mask was made, and no stroke has changed it yet
  const blank = useRef(false)
  const stroke = useRef<ReturnType<typeof startStroke> | null>(null)
  // The texture the canvas shows, and which load of one it came from: a stroke whose mask was
  // replaced while it was being saved, as by an undo, is dropped
  const shown = useRef<string | null>(null)
  const load = useRef(0)
  const [loading, setLoading] = useState(true)
  // In a 3D scene it lies in depth, and only its own pixels count
  const plane = view && spacePlane(document, layer, view)
  const box = plane
    ? { left: 0, top: 0, width: layer.size[0], height: layer.size[1] }
    : layerBox(layer, document)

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
    if (paint === 'flow') return drawFlow(context, current)
    context.putImageData(maskImage(current, changed, true), changed.x, changed.y)
  }

  const show = async (next: string) => {
    const id = ++load.current
    shown.current = next
    stroke.current = null
    setLoading(true)
    const source = next ? await readTexture(next) : null
    const loaded = source ? await decodeMask(source, layer.size, paint).catch(() => null) : null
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
    if (plane)
      return plane.pointAt(
        (event.clientX - rect.left) / rect.width,
        (event.clientY - rect.top) / rect.height,
      )
    const [x, y] = unzoomPoint(
      document,
      ((event.clientX - rect.left) / rect.width) * document.width,
      ((event.clientY - rect.top) / rect.height) * document.height,
    )
    return pointOnBox(box, document, x, y)
  }

  const strokeTo = (point: [number, number]) => {
    // A tilted picture has no spot under the pointer past its horizon, or seen edge-on
    if (stroke.current && point.every(Number.isFinite)) draw(stroke.current(point))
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
        // With Alt held the view behind takes the pointer, to look around
        looking && 'pointer-events-none',
        loading ? 'cursor-progress' : onPick ? 'cursor-pointer' : 'cursor-crosshair',
      )}
      onPointerDown={(event) => {
        if (event.button !== 0 || loading) return
        if (onPick) {
          const point = pointOn(event, event.currentTarget)
          const value = mask.current
            ? maskValue(mask.current, [box.width, box.height], point)
            : paint === 'mask'
              ? 255
              : 0
          if (value !== null) onPick(value)
          return
        }
        event.currentTarget.setPointerCapture(event.pointerId)
        if (!mask.current) {
          blank.current = true
          mask.current = blankMask(layer.size, paint, brush.mode === 'paint' ? 0 : 255)
          draw()
        }
        // A fixed direction is the canvas's, and strokes run along the picture's own axes
        const angle = directionOnBox(box, brush.angle)
        const size = [box.width, box.height] as const
        stroke.current = startStroke(mask.current, { ...brush, angle }, size)
        strokeTo(pointOn(event, event.currentTarget))
      }}
      onPointerMove={(event) => {
        moveRing(event)
        if (!stroke.current) return
        // Every position since the last frame, so a fast curve does not turn into straight lines
        for (const moved of event.nativeEvent.getCoalescedEvents()) {
          strokeTo(pointOn(moved, event.currentTarget))
        }
      }}
      onLostPointerCapture={() => {
        if (!stroke.current || !mask.current) return
        stroke.current = null
        // A press that left an empty slot's mask as it was, such as one a flow has no way to follow
        const [first] = mask.current.pixels
        if (blank.current && mask.current.pixels.every((value) => value === first)) {
          mask.current = null
          draw()
          return
        }
        blank.current = false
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
        style={
          plane
            ? { left: '50%', top: '50%', width: 1, height: 1, transform: plane.css }
            : asPercent(box, document)
        }
      />
      <div
        ref={ring}
        className={cn(
          'pointer-events-none invisible absolute aspect-square -translate-1/2 rounded-full border border-white shadow-[0_0_0_1px_rgb(0_0_0/0.6)]',
          onPick && 'opacity-0',
        )}
        style={{
          width: `${brush.size * (plane?.scale ?? sceneZoom(document) / document.width) * 100}%`,
        }}
      />
    </div>
  )
}
