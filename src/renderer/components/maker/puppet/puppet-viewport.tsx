import { createContext, use, useEffect, useRef, useState, type PointerEvent } from 'react'
import type { PuppetPicture } from '@wallpaperx/puppet/mesh'
import type { ModelData } from '@wallpaperx/puppet/model'
import type { PuppetPose } from '@wallpaperx/puppet/pose'
import type { Point } from '@/lib/puppet-edit'
import { cn } from '@/lib/utils'
import { createMeshView, type MeshScene } from './mesh-view'

/** From a point of the picture, counted from its middle with Y up, to the canvas, and back. */
export interface Lens {
  scale: number
  onCanvas(this: void, point: Point): [number, number]
  onPicture(this: void, point: Point): [number, number]
}

export interface PointerHit {
  at: [number, number]
  lens: Lens
  /** Adds to what is picked. */
  add: boolean
}

export interface ViewportTool {
  cursor?: string
  onDown?(this: void, hit: PointerHit): void
  onDrag?(this: void, hit: PointerHit): void
  onUp?(this: void, hit: PointerHit): void
  onDoubleClick?(this: void, hit: PointerHit): void
  /** The size of a brush, in picture pixels, drawn round the pointer. */
  brush?: number
}

export interface Camera {
  zoom: number
  pan: Point
}
/** Where the steps of the editor look at the puppet from, which they share. */
export const CameraContext = createContext<[Camera, (camera: Camera) => void]>([
  { zoom: 1, pan: [0, 0] },
  () => undefined,
])

interface PuppetViewportProps {
  picture: PuppetPicture & { image: TexImageSource }
  model: ModelData
  pose: PuppetPose
  colors?: MeshScene['colors']
  faint?: MeshScene['faint']
  tool: ViewportTool
  /** Draws bones, points and masks over the puppet. */
  overlay: (context: CanvasRenderingContext2D, lens: Lens) => void
  label: string
}

/** The puppet on its picture's ground. The wheel zooms, and the middle or right button pans. */
export function PuppetViewport({
  picture,
  model,
  pose,
  colors,
  faint,
  tool,
  overlay,
  label,
}: PuppetViewportProps) {
  const box = useRef<HTMLDivElement>(null)
  const mesh = useRef<HTMLCanvasElement>(null)
  const top = useRef<HTMLCanvasElement>(null)
  const view = useRef<ReturnType<typeof createMeshView>>(null)
  const [size, setSize] = useState<[number, number]>([0, 0])
  const [{ zoom, pan }, setCamera] = use(CameraContext)
  const [failed, setFailed] = useState(false)
  const panning = useRef<{ from: Point; pan: Point } | null>(null)
  const pressed = useRef(false)

  const { width, height, image } = picture
  const fit = Math.min(size[0] / width, size[1] / height) * 0.86
  const scale = fit * zoom
  const middle: Point = [size[0] / 2 + pan[0], size[1] / 2 + pan[1]]
  const lens: Lens = {
    scale,
    onCanvas: ([x, y]) => [middle[0] + x * scale, middle[1] - y * scale],
    onPicture: ([x, y]) => [(x - middle[0]) / scale, (middle[1] - y) / scale],
  }

  useEffect(() => {
    const element = box.current
    if (!element) return undefined
    const watch = new ResizeObserver(([entry]) =>
      setSize([Math.round(entry.contentRect.width), Math.round(entry.contentRect.height)]),
    )
    watch.observe(element)
    return () => watch.disconnect()
  }, [])
  useEffect(() => {
    if (!mesh.current) return undefined
    view.current = createMeshView(mesh.current, image)
    setFailed(view.current === null)
    return () => {
      view.current?.dispose()
      view.current = null
    }
  }, [image])

  // Both canvases are drawn again whenever anything on them changed
  useEffect(() => {
    const context = top.current?.getContext('2d')
    if (!context || scale <= 0) return
    view.current?.draw({
      mesh: model.meshes[0],
      pose,
      colors,
      faint,
      scale: scale * devicePixelRatio,
      middle: [middle[0] * devicePixelRatio, middle[1] * devicePixelRatio],
    })
    context.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0)
    context.clearRect(0, 0, size[0], size[1])
    const [left, up] = lens.onCanvas([-width / 2, height / 2])
    context.strokeStyle = 'rgb(128 128 128 / 0.5)'
    context.lineWidth = 1
    context.strokeRect(left, up, width * scale, height * scale)
    overlay(context, lens)
  })

  const canvasPoint = (event: { clientX: number; clientY: number }): Point => {
    const rect = box.current?.getBoundingClientRect()
    return [event.clientX - (rect?.left ?? 0), event.clientY - (rect?.top ?? 0)]
  }
  const hit = (event: PointerEvent | React.MouseEvent): PointerHit => ({
    at: lens.onPicture(canvasPoint(event)),
    lens,
    add: event.shiftKey || event.ctrlKey,
  })
  const ring = useRef<HTMLDivElement>(null)
  const pixels = { width: size[0] * devicePixelRatio, height: size[1] * devicePixelRatio }

  return (
    <div
      ref={box}
      role="application"
      aria-label={label}
      className={cn(
        'relative min-h-0 min-w-0 flex-1 touch-none overflow-hidden select-none',
        'bg-[repeating-conic-gradient(var(--muted)_0_25%,transparent_0_50%)] bg-[length:24px_24px]',
      )}
      style={{ cursor: tool.cursor ?? 'default' }}
      onContextMenu={(event) => event.preventDefault()}
      onWheel={(event) => {
        if (event.deltaY === 0) return
        const at = canvasPoint(event)
        const factor = event.deltaY < 0 ? 1.2 : 1 / 1.2
        const next = Math.min(40, Math.max(0.2, zoom * factor))
        const share = next / zoom
        // What is under the pointer stays there
        setCamera({
          zoom: next,
          pan: [
            at[0] - size[0] / 2 - (at[0] - middle[0]) * share,
            at[1] - size[1] / 2 - (at[1] - middle[1]) * share,
          ],
        })
      }}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId)
        if (event.button !== 0) {
          event.preventDefault()
          panning.current = { from: canvasPoint(event), pan }
          return
        }
        pressed.current = true
        tool.onDown?.(hit(event))
      }}
      onPointerMove={(event) => {
        const at = canvasPoint(event)
        if (ring.current) {
          ring.current.style.transform = `translate(${at[0]}px, ${at[1]}px) translate(-50%, -50%)`
          ring.current.style.visibility = 'visible'
        }
        if (panning.current) {
          const { from, pan: before } = panning.current
          setCamera({ zoom, pan: [before[0] + at[0] - from[0], before[1] + at[1] - from[1]] })
          return
        }
        if (pressed.current) tool.onDrag?.(hit(event))
      }}
      onLostPointerCapture={(event) => {
        panning.current = null
        if (!pressed.current) return
        pressed.current = false
        tool.onUp?.(hit(event))
      }}
      onPointerLeave={() => {
        if (ring.current) ring.current.style.visibility = 'hidden'
      }}
      onDoubleClick={(event) => tool.onDoubleClick?.(hit(event))}
    >
      <canvas ref={mesh} {...pixels} className="pointer-events-none absolute inset-0 size-full" />
      <canvas ref={top} {...pixels} className="pointer-events-none absolute inset-0 size-full" />
      {tool.brush !== undefined && (
        <div
          ref={ring}
          className="pointer-events-none invisible absolute top-0 left-0 rounded-full border border-white shadow-[0_0_0_1px_rgb(0_0_0/0.6)]"
          style={{ width: tool.brush * scale, height: tool.brush * scale }}
        />
      )}
      {failed && (
        <p role="alert" className="bg-background/90 absolute inset-x-0 top-0 p-3 text-sm">
          The puppet can’t be shown, as WebGL isn’t available
        </p>
      )}
    </div>
  )
}
