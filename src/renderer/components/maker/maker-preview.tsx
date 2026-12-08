import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
} from 'react'
import { useQuery } from '@tanstack/react-query'
import { AlertCircle, ImagePlus, Loader2, Maximize, RotateCcw } from 'lucide-react'
import { makerPreviewUrl, MAKER_PREVIEW_SIDE, type MakerProject } from '@wallpaperx/contracts/maker'
import { useImageDrop } from '@/hooks/use-image-drop'
import { usePreviewStream } from '@/hooks/use-preview-stream'
import { isElectronRenderer, mediaUrl } from '@/lib/platform'
import { invalidate, rpcCall, rpcKey, rpcQuery } from '@/lib/rpc'
import { cn } from '@/lib/utils'

interface MakerPreviewProps {
  project: MakerProject
  /** Canvas size, from the document being edited. */
  width: number
  height: number
  /** Whether linux-wallpaperengine is installed to draw frames. */
  canRender: boolean
  /** An edit is waiting for its save, so the frame shown is about to change. */
  pending: boolean
  /** A picture dropped on the preview, to add as a layer. */
  onDropImage: (file: File) => void
  /** Drawn over the frame, at its size: the layer outlines. Told whether the frame is behind. */
  children?: (busy: boolean) => ReactNode
}

const FIT = { zoom: 1, x: 0, y: 0 }
const MAX_ZOOM = 4

function previewView(zoom: number, x: number, y: number) {
  const limit = (zoom - 1) / 2
  return {
    zoom,
    x: Math.max(-limit, Math.min(limit, x)),
    y: Math.max(-limit, Math.min(limit, y)),
  }
}

/**
 * The project as linux-wallpaperengine draws it. Where the renderer can stream frames off
 * screen, the preview plays live and starts again after every save; otherwise it is one frame,
 * rendered again after every save. The last good frame stays up while the next renders, so the
 * preview never blanks or flickers.
 */
export function MakerPreview({
  project,
  width,
  height,
  canRender,
  pending,
  onDropImage,
  children,
}: MakerPreviewProps) {
  // The live preview, fetched through the app's own protocol, so only in the app window
  const { data: snapshot } = useQuery(rpcQuery('maker.snapshot'))
  const canStream = canRender && Boolean(snapshot?.canStream) && isElectronRenderer()
  // In the app window the live preview shows each edit, so a still is only taken for the
  // project's thumbnail, once on leaving; elsewhere each saved edit is rendered as a still
  const render = useQuery({
    queryKey: rpcKey('maker.render', { id: project.id }),
    queryFn: async () => {
      const result = await rpcCall('maker.render', { id: project.id })
      // The render also rewrote the project's preview image, which the list shows
      if (result.success) void invalidate('maker.snapshot')
      return result
    },
    enabled: canRender && snapshot !== undefined && !canStream,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: false,
  })

  // The newest frame that rendered; a failed render keeps the one before on screen
  const [frame, setFrame] = useState<string | null>(null)
  if (render.data?.success && render.data.image !== frame) setFrame(render.data.image)

  const canvas = useRef<HTMLCanvasElement>(null)
  // Bumped by Retry: a new address starts the stream again
  const [attempt, setAttempt] = useState(0)
  // The saved document the stream plays. A thumbnail written since makes the project newer too,
  // but leaves its document the same object, so the stream plays on
  const [streamed, setStreamed] = useState({ document: project.document, at: project.updatedAt })
  if (project.document !== streamed.document) {
    setStreamed({ document: project.document, at: project.updatedAt })
  }
  // Leaving takes the still the project list shows, when it lacks edits saved since, even ones
  // from a session that ended without leaving the editor
  const leave = useEffectEvent(() => {
    if (!canStream || !project.thumbnailStale) return
    void rpcCall('maker.render', { id: project.id }).then((result) => {
      if (result.success) void invalidate('maker.snapshot')
    })
  })
  useEffect(() => () => leave(), [])
  const [view, setView] = useState(FIT)
  const [pan, setPan] = useState<{ clientX: number; clientY: number; x: number; y: number } | null>(
    null,
  )
  const detail = view.zoom > 1 && Math.max(width, height) > MAKER_PREVIEW_SIDE ? 'high' : 'fit'
  const live = usePreviewStream(
    canvas,
    canStream
      ? `${makerPreviewUrl(project.id, streamed.at)}&attempt=${attempt}&detail=${detail}`
      : null,
  )
  const forwardPointer = (event: PointerEvent<HTMLDivElement>) => {
    if (!canStream || !event.isPrimary) return
    const rect = event.currentTarget.getBoundingClientRect()
    const x = (event.clientX - rect.left) / rect.width
    const y = (event.clientY - rect.top) / rect.height
    const inside = x >= 0 && x <= 1 && y >= 0 && y <= 1 && event.type !== 'pointerleave'
    live.setPointer(
      Math.max(0, Math.min(1, x)),
      Math.max(0, Math.min(1, y)),
      inside ? (event.buttons & 3) | 4 : 0,
    )
  }

  const { dragging, dropProps } = useImageDrop(onDropImage)
  const shown = frame ?? (project.thumbnail ? mediaUrl(project.thumbnail, project.updatedAt) : null)
  // Busy until the source in use draws the newest version: the stream's first frame, or the still
  const busy = canRender && (pending || (canStream ? live.starting : render.isFetching))
  const error =
    live.error ??
    (render.data && !render.data.success ? render.data.error : null) ??
    // The request itself failed, before the renderer could answer
    (render.isError ? 'The preview could not be rendered' : null)

  return (
    <div
      {...dropProps}
      // A size container, so the frame can fit both its width and its height
      className="[container-type:size] relative flex min-h-0 min-w-0 flex-1 items-center justify-center"
    >
      <div
        onWheel={(event) => {
          if (!canStream || event.deltaY === 0 || event.ctrlKey || pan) return
          const rect = event.currentTarget.getBoundingClientRect()
          const x = (event.clientX - rect.left) / rect.width - 0.5
          const y = (event.clientY - rect.top) / rect.height - 0.5
          setView((current) => {
            const zoom = Math.max(
              1,
              Math.min(MAX_ZOOM, current.zoom * (event.deltaY < 0 ? 1.2 : 1 / 1.2)),
            )
            const scale = zoom / current.zoom
            return previewView(zoom, x - (x - current.x) * scale, y - (y - current.y) * scale)
          })
        }}
        onPointerDown={(event) => {
          if (!canStream || view.zoom === 1 || event.button !== 1) return
          event.preventDefault()
          event.currentTarget.setPointerCapture(event.pointerId)
          setPan({ clientX: event.clientX, clientY: event.clientY, x: view.x, y: view.y })
        }}
        onPointerMove={(event) => {
          if (!pan) return
          const rect = event.currentTarget.getBoundingClientRect()
          setView(
            previewView(
              view.zoom,
              pan.x + (event.clientX - pan.clientX) / rect.width,
              pan.y + (event.clientY - pan.clientY) / rect.height,
            ),
          )
        }}
        onLostPointerCapture={(event) => {
          if (event.target === event.currentTarget) setPan(null)
        }}
        className={cn(
          'bg-muted relative overflow-hidden overscroll-contain',
          dragging && 'ring-primary ring-2',
          pan && 'cursor-grabbing',
        )}
        style={{
          aspectRatio: `${width} / ${height}`,
          width: `min(100cqw, calc(100cqh * ${width / height}))`,
        }}
      >
        <div
          onPointerDown={forwardPointer}
          onPointerMove={forwardPointer}
          onPointerUp={forwardPointer}
          onPointerLeave={forwardPointer}
          onPointerCancel={() => live.setPointer(0.5, 0.5, 0)}
          className={cn('absolute inset-0', pan && 'pointer-events-none')}
          style={{ transform: `translate(${view.x * 100}%, ${view.y * 100}%) scale(${view.zoom})` }}
        >
          {shown && (
            <img
              src={shown}
              alt={`Preview of ${project.document.title}`}
              draggable={false}
              className={cn(
                'size-full object-contain',
                !frame && canRender && 'opacity-60 blur-[1px]',
              )}
            />
          )}

          {canStream && (
            <canvas
              ref={canvas}
              aria-label={`Live preview of ${project.document.title}`}
              className={cn(
                'absolute inset-0 size-full object-contain',
                !live.showing && 'invisible',
              )}
            />
          )}

          {children?.(busy)}
        </div>

        {view.zoom > 1 && (
          <button
            type="button"
            aria-label="Reset preview to fit"
            title="Reset preview to fit · Middle-drag to pan"
            className="bg-background/90 hover:bg-background absolute top-2 left-2 flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs shadow-sm"
            onClick={() => setView(FIT)}
          >
            <Maximize className="size-3.5" aria-hidden />
            Fit
          </button>
        )}

        {dragging && (
          <div className="bg-background/70 absolute inset-0 flex flex-col items-center justify-center gap-2 text-sm">
            <ImagePlus className="size-8 opacity-70" aria-hidden />
            Add as a layer
          </div>
        )}

        <div className="pointer-events-none absolute top-2 right-2 flex flex-col items-end gap-1.5">
          {busy && (
            <span
              className="bg-background/80 text-muted-foreground flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs shadow-sm backdrop-blur"
              role="status"
            >
              <Loader2 className="size-3 animate-spin" aria-hidden />
              Rendering
            </span>
          )}
          {!canRender && (
            <span className="bg-background/90 text-muted-foreground rounded-md px-2.5 py-1.5 text-xs shadow-sm">
              Install linux-wallpaperengine for a live preview
            </span>
          )}
          {!busy && error && (
            <span
              className="bg-background/90 text-destructive pointer-events-auto flex max-w-72 items-start gap-1.5 rounded-md py-1.5 pr-1 pl-2.5 text-xs shadow-sm"
              role="alert"
              title={error}
            >
              <AlertCircle className="mt-px size-3.5 shrink-0" aria-hidden />
              <span className="line-clamp-3 flex-1">{error}</span>
              <button
                type="button"
                onClick={() => {
                  if (live.error) setAttempt(attempt + 1)
                  else void render.refetch()
                }}
                className="hover:bg-destructive/10 -my-0.5 flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 font-medium"
              >
                <RotateCcw className="size-3" aria-hidden />
                Retry
              </button>
            </span>
          )}
        </div>
      </div>
    </div>
  )
}
