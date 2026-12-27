import { useEffect, useEffectEvent, useRef } from 'react'
import type { MakerDocument } from '@wallpaperx/contracts/maker'
import type { MakerCameraPose } from '@wallpaperx/contracts/maker-space'
import type { SpaceView } from '@/hooks/use-space-view'
import { CameraBar } from './camera-bar'

/** Over the preview while a 2D scene is seen through a camera: drag moves it, and the wheel zooms it. */
export function CameraPan({ document, space }: { document: MakerDocument; space: SpaceView }) {
  const surface = useRef<HTMLDivElement>(null)
  const drag = useRef<{ x: number; y: number; pose: MakerCameraPose } | null>(null)
  const { pose, move } = space

  // React listens for the wheel passively, and the preview behind would zoom too
  const onWheel = useEffectEvent((event: WheelEvent) => {
    event.preventDefault()
    event.stopPropagation()
    if (!pose || event.deltaY === 0) return
    const zoom = Math.min(20, Math.max(0.05, pose.zoom * (event.deltaY < 0 ? 1.1 : 1 / 1.1)))
    move({ ...pose, zoom: Math.round(zoom * 1000) / 1000 }, true)
  })
  useEffect(() => {
    const element = surface.current
    const listen = (event: WheelEvent) => onWheel(event)
    element?.addEventListener('wheel', listen, { passive: false })
    return () => element?.removeEventListener('wheel', listen)
  }, [])

  const dragged = (event: React.PointerEvent<HTMLDivElement>): MakerCameraPose | null => {
    const start = drag.current
    if (!start) return null
    const { width } = event.currentTarget.getBoundingClientRect()
    const unit = document.width / width / start.pose.zoom
    const x = Math.round(start.pose.eye[0] - (event.clientX - start.x) * unit)
    const y = Math.round(start.pose.eye[1] + (event.clientY - start.y) * unit)
    return { ...start.pose, eye: [x, y, 0], center: [x, y, -1] }
  }

  return (
    <>
      <div
        ref={surface}
        className="absolute inset-0 cursor-grab touch-none active:cursor-grabbing"
        onPointerDown={(event) => {
          if (event.button !== 0 || !pose) return
          event.currentTarget.setPointerCapture(event.pointerId)
          drag.current = { x: event.clientX, y: event.clientY, pose }
        }}
        onPointerMove={(event) => {
          const next = dragged(event)
          if (next) move(next, false)
        }}
        onPointerUp={(event) => {
          const next = dragged(event)
          drag.current = null
          if (next) move(next, true)
        }}
        onPointerCancel={() => {
          drag.current = null
        }}
      />
      <CameraBar space={space} />
    </>
  )
}
