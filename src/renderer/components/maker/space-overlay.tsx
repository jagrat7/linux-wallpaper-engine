import { Globe, House } from 'lucide-react'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import type { MakerDocument, MakerLayer } from '@wallpaperx/contracts/maker'
import { IconButton } from '@/components/ui/icon-button'
import type { MakerChange } from '@/hooks/use-maker-editor'
import type { SpaceView } from '@/hooks/use-space-view'
import { layerLabel, layerLocked } from '@/lib/maker'
import { placeLayer } from '@/lib/maker-space'
import { SpaceViewport } from '@/lib/space-viewport'
import { CameraBar } from './camera-bar'
import type { EditorView } from './preview-tools'

interface SpaceOverlayProps {
  document: MakerDocument
  selected: MakerLayer | null
  onSelect: (id: number) => void
  change: MakerChange
  view: EditorView
  space: SpaceView
  /** While the timeline is open, moving what has keys keys it at the frame shown. */
  timeline: boolean
  /** The renderer draws 3D scenes as they are laid out here. */
  canDraw?: boolean
}

/** Outlines a 3D scene's layers over the preview, with handles that move, turn and scale the picked one. */
export function SpaceOverlay(props: SpaceOverlayProps) {
  const { document, selected, view, space, timeline } = props
  const canvas = useRef<HTMLCanvasElement>(null)
  const viewport = useRef<SpaceViewport | null>(null)
  const [local, setLocal] = useState(false)

  const onPick = useEffectEvent((id: number | null) => id !== null && props.onSelect(id))
  const onView = useEffectEvent(space.move)
  const onPlace = useEffectEvent((id: number, place: Parameters<typeof placeLayer>[2]) =>
    props.change((current) => placeLayer(current, id, place, timeline ? space.seconds : null), {
      group: `place:${id}`,
    }),
  )
  useEffect(() => {
    if (!canvas.current) return undefined
    const made = new SpaceViewport(canvas.current, {
      onPick: (id) => onPick(id),
      onPlace: (id, place) => onPlace(id, place),
      onView: (pose, done) => onView(pose, done),
    })
    viewport.current = made
    return () => {
      viewport.current = null
      made.dispose()
    }
  }, [])

  const { pose, look, path, seconds } = space
  useEffect(() => {
    if (!pose) return
    viewport.current?.update({
      document,
      selected: selected?.id ?? null,
      pose,
      tool: view.tool,
      local,
      grid: view.grid,
      boxes: view.box,
      seconds,
      through: look?.layer ?? null,
      path: path?.id ?? null,
      locked: selected ? layerLocked(document, selected) : false,
    })
  })

  return (
    <>
      <canvas
        ref={canvas}
        tabIndex={0}
        aria-label={
          selected
            ? `3D view, ${layerLabel(selected)} picked. Right-drag looks around, with W A S D to fly`
            : '3D view. Right-drag looks around, with W A S D to fly'
        }
        className="absolute inset-0 size-full touch-none outline-none [--space-accent:#4f9dff]"
      />
      {(view.tool === 'move' || view.tool === 'rotate') && (
        <IconButton
          size="sm"
          icon={local ? House : Globe}
          pressed={local}
          aria-label="Turn the handles with the layer"
          title={local ? 'Handles follow the layer' : 'Handles follow the scene'}
          onClick={() => setLocal(!local)}
          className="bg-background/90 absolute top-2 left-2"
        />
      )}
      <CameraBar space={space} />
      {props.canDraw === false && (
        <p className="bg-background/90 absolute top-2 left-1/2 -translate-x-1/2 rounded-md px-3 py-1.5 text-xs shadow-sm">
          Update linux-wallpaperengine to see 3D scenes as they are
        </p>
      )}
    </>
  )
}
