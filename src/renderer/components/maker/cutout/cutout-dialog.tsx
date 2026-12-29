import { useEffect, useEffectEvent, useRef, useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  Brush as BrushIcon,
  Eraser,
  Lasso,
  Loader2,
  MousePointerClick,
  Move,
  Plus,
  Trash2,
  Undo2,
  type LucideIcon,
} from 'lucide-react'
import type { ModelData } from '@wallpaperx/puppet/model'
import type { PuppetPose } from '@wallpaperx/puppet/pose'
import { SelectControl } from '@/components/settings/controls/select-control'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { IconButton } from '@/components/ui/icon-button'
import type { EditedPicture } from '@/hooks/use-puppet-editor'
import { openModels, type Models, type PickPoint } from '@/lib/cutout/models'
import type { CutPart } from '@/lib/cutout/pixels'
import { blankMask, startStroke, type Mask } from '@/lib/mask-brush'
import type { Point } from '@/lib/puppet-edit'
import { cn } from '@/lib/utils'
import { InspectorRow } from '../inspector-row'
import { NameField } from '../name-field'
import { PANEL_FIELD } from '../number-field'
import { CameraContext, PuppetViewport, type Camera, type Lens } from '../puppet/puppet-viewport'
import { StepPanel } from '../puppet/step-panel'
import { PanelGroup } from '../puppet/panel-group'
import { SwitchRow } from '../switch-row'
import { ValueSlider } from '../value-slider'

/** The parts as they were picked, on masks that may be smaller than the picture. */
export interface CutResult {
  as: 'layers' | 'puppet'
  parts: CutPart[]
  mask: { width: number; height: number }
  fill: boolean
}

type Tool = 'pick' | 'paint' | 'erase' | 'lasso' | 'joint'
const TOOLS: Record<Tool, { icon: LucideIcon; label: string }> = {
  pick: { icon: MousePointerClick, label: 'Pick' },
  paint: { icon: BrushIcon, label: 'Paint' },
  erase: { icon: Eraser, label: 'Erase' },
  lasso: { icon: Lasso, label: 'Lasso' },
  joint: { icon: Move, label: 'Joint' },
}
const COLORS = [
  '#ff5050',
  '#3aa0ff',
  '#ffd166',
  '#3ddc97',
  '#c77dff',
  '#ff9f43',
  '#4dd0e1',
  '#f06292',
]
const colorOf = (id: number) => COLORS[(id - 1) % COLORS.length]
const UNDO_LIMIT = 20
const NO_PARENT = 'none'

/** The picture on two triangles, as the puppet editor's viewport draws puppets. */
const flat = ({ width, height }: { width: number; height: number }) => {
  const [x, y] = [width / 2, height / 2]
  const positions = [-x, y, 0, x, y, 0, x, -y, 0, -x, -y, 0]
  const model: ModelData = {
    meshes: [
      {
        material: '',
        positions,
        uvs: [0, 0, 1, 0, 1, 1, 0, 1],
        indices: [0, 2, 1, 0, 3, 2],
        parts: [{ bone: 0, first: 0, count: 6 }],
      },
    ],
  }
  const pose: PuppetPose = {
    world: [],
    controllers: [],
    positions: Float32Array.from(positions),
    alphas: new Float32Array(4).fill(1),
    order: [0],
  }
  return { model, pose }
}

/** A selection as a tint to lay over the picture. */
function tint(picked: Uint8Array, { width, height }: Mask, color: string): HTMLCanvasElement {
  const canvas = Object.assign(document.createElement('canvas'), { width, height })
  const image = new ImageData(width, height)
  const [red, green, blue] = [1, 3, 5].map((at) => Number.parseInt(color.slice(at, at + 2), 16))
  const colors = new Uint32Array(image.data.buffer)
  const rgb = (blue << 16) | (green << 8) | red
  for (let at = 0; at < colors.length; at++) colors[at] = ((picked[at] * 0.55) << 24) | rgb
  canvas.getContext('2d')?.putImageData(image, 0, 0)
  return canvas
}

interface CutoutDialogProps {
  name: string
  picture: EditedPicture
  onClose: () => void
  /** Makes what was cut; returns why it could not, or null. */
  onCut: (result: CutResult, models: Models) => Promise<string | null>
}

/** Cuts parts out of a picture, as layers of their own or as the limbs of a puppet. */
export function CutoutDialog({ name, picture, onClose, onCut }: CutoutDialogProps) {
  const frame: Point = [picture.width, picture.height]
  const [blank] = useState(() => blankMask(frame))
  const [{ model, pose }] = useState(() => flat(picture))
  const [models] = useState(() => openModels(picture.image))
  const camera = useState<Camera>({ zoom: 1, pan: [0, 0] })
  const [as, setAs] = useState<CutResult['as']>('layers')
  const [fill, setFill] = useState(true)
  const [{ parts, past }, setState] = useState<{ parts: CutPart[]; past: CutPart[][] }>(() => ({
    parts: [
      { id: 1, name: 'Foreground', picked: blank.pixels, joint: [frame[0] / 2, frame[1] / 2] },
    ],
    past: [],
  }))
  const [chosen, setChosen] = useState(1)
  const [tool, setTool] = useState<Tool>('pick')
  const [size, setSize] = useState(Math.round(Math.max(...frame) / 25))
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  // The clicks since anything else was done, which the model answers together
  const clicks = useRef<{ part: number; before: Uint8Array; points: PickPoint[] } | null>(null)
  const drag = useRef<{ from: Point; points: Point[] } | null>(null)
  const stroke = useRef<{ mask: Mask; paint: ReturnType<typeof startStroke> } | null>(null)
  const [, redraw] = useState(0)
  const tints = useRef(new Map<number, { picked: Uint8Array; canvas: HTMLCanvasElement }>())

  const part = parts.find(({ id }) => id === chosen) ?? parts[0]
  const change = (next: (parts: CutPart[]) => CutPart[], keep = true) =>
    setState((state) => ({
      parts: next(state.parts),
      past: keep ? [...state.past, state.parts].slice(-UNDO_LIMIT) : state.past,
    }))
  const changePart = (id: number, next: Partial<CutPart>, keep = true) =>
    change((all) => all.map((one) => (one.id === id ? { ...one, ...next } : one)), keep)
  const undo = () => {
    clicks.current = null
    setState((state) => {
      const before = state.past.at(-1)
      return before ? { parts: before, past: state.past.slice(0, -1) } : state
    })
  }

  useEffect(() => () => models.close(), [models])
  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'z') return
    event.preventDefault()
    event.stopPropagation()
    if (!busy) undo()
  })
  useEffect(() => {
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [])

  // From the picture's middle with Y up, to shares and pixels from its top left
  const share = ([x, y]: Point): Point => [x / frame[0] + 0.5, 0.5 - y / frame[1]]
  const pixel = (at: Point): Point => {
    const [x, y] = share(at)
    return [x * frame[0], y * frame[1]]
  }
  const fromPixel = ([x, y]: readonly [number, number]): Point => [
    x - frame[0] / 2,
    frame[1] / 2 - y,
  ]

  const pick = async (points: PickPoint[]) => {
    const own =
      clicks.current?.part === part.id
        ? clicks.current
        : { part: part.id, before: part.picked, points: [] }
    clicks.current = { ...own, points: [...own.points, ...points] }
    const asked = clicks.current
    setError(null)
    setBusy('Looking at the picture…')
    try {
      // Only taking away: what is there is picked, and taken out of what was picked before
      const away = asked.points.every(({ label }) => label === 0)
      const found = await models.pick(
        away ? asked.points.map((point) => ({ ...point, label: 1 })) : asked.points,
        blank,
      )
      if (clicks.current !== asked) return
      changePart(part.id, {
        picked: asked.before.map((value, at) =>
          away ? Math.min(value, 255 - found.pixels[at]) : Math.max(value, found.pixels[at]),
        ),
      })
    } catch (reason) {
      clicks.current = null
      setError(
        `${reason instanceof Error ? reason.message : 'The picture could not be looked at'}. Paint or lasso the part instead`,
      )
      setTool('paint')
    } finally {
      setBusy(null)
    }
  }

  const enclose = (points: readonly Point[], out: boolean) => {
    const canvas = Object.assign(document.createElement('canvas'), {
      width: blank.width,
      height: blank.height,
    })
    const context = canvas.getContext('2d', { willReadFrequently: true })
    if (!context || points.length < 3) return
    context.beginPath()
    points.forEach((point, index) => {
      const [x, y] = share(point)
      context[index ? 'lineTo' : 'moveTo'](x * blank.width, y * blank.height)
    })
    context.fill()
    const { data } = context.getImageData(0, 0, blank.width, blank.height)
    changePart(part.id, {
      picked: part.picked.map((value, at) =>
        out ? Math.min(value, 255 - data[at * 4 + 3]) : Math.max(value, data[at * 4 + 3]),
      ),
    })
  }

  const cut = async () => {
    const used = parts.filter(({ picked }) => picked.some((value) => value > 0))
    if (used.length === 0) {
      setError('Pick something in the picture first')
      return
    }
    setError(null)
    setBusy(fill ? 'Filling in what is behind…' : 'Cutting…')
    setError(await onCut({ as, parts: used, mask: blank, fill }, models))
    setBusy(null)
  }

  const overlay = (context: CanvasRenderingContext2D, lens: Lens) => {
    const [left, top] = lens.onCanvas([-frame[0] / 2, frame[1] / 2])
    for (const one of parts.toReversed()) {
      const live = one.id === part.id ? stroke.current?.mask.pixels : undefined
      const picked = live ?? one.picked
      let known = tints.current.get(one.id)
      if (!known || known.picked !== picked || live) {
        known = { picked, canvas: tint(picked, blank, colorOf(one.id)) }
        tints.current.set(one.id, known)
      }
      context.globalAlpha = one.id === part.id ? 1 : 0.6
      context.drawImage(known.canvas, left, top, frame[0] * lens.scale, frame[1] * lens.scale)
    }
    context.globalAlpha = 1
    const dragged = drag.current
    if (dragged && dragged.points.length > 0) {
      context.beginPath()
      if (tool === 'pick') {
        const [a, b] = [dragged.from, dragged.points.at(-1) ?? dragged.from].map(lens.onCanvas)
        context.rect(a[0], a[1], b[0] - a[0], b[1] - a[1])
      } else {
        for (const point of dragged.points) context.lineTo(...lens.onCanvas(point))
        context.closePath()
      }
      context.setLineDash([5, 4])
      context.strokeStyle = 'white'
      context.lineWidth = 1.5
      context.stroke()
      context.setLineDash([])
    }
    if (as !== 'puppet') return
    for (const one of parts) {
      const [x, y] = lens.onCanvas(fromPixel(one.joint))
      const parent = parts.find(({ id }) => id === one.parent)
      if (parent) {
        context.beginPath()
        context.moveTo(x, y)
        context.lineTo(...lens.onCanvas(fromPixel(parent.joint)))
        context.strokeStyle = 'rgb(255 255 255 / 0.8)'
        context.lineWidth = 1.5
        context.stroke()
      }
      context.beginPath()
      context.arc(x, y, one.id === part.id ? 7 : 5, 0, Math.PI * 2)
      context.fillStyle = colorOf(one.id)
      context.fill()
      context.strokeStyle = 'white'
      context.lineWidth = 2
      context.stroke()
    }
  }

  const strokeAt = ([x, y]: Point): Point => [x, -y]
  const tools = (Object.keys(TOOLS) as Tool[]).filter((one) => one !== 'joint' || as === 'puppet')

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex h-[94vh] max-w-[96vw] flex-col gap-0 overflow-hidden p-0 sm:max-w-[96vw]">
        <header className="flex h-12 shrink-0 items-center gap-3 border-b pr-12 pl-4">
          <DialogTitle className="max-w-40 truncate text-sm">Cut up {name}</DialogTitle>
          <DialogDescription className="sr-only">
            Picks parts of the picture to make layers or a puppet of
          </DialogDescription>
          <nav aria-label="Tools" className="flex gap-0.5">
            {tools.map((id) => {
              const { icon: Icon, label } = TOOLS[id]
              return (
                <Button
                  key={id}
                  size="xs"
                  variant={id === tool ? 'secondary' : 'ghost'}
                  aria-pressed={id === tool}
                  onClick={() => {
                    clicks.current = null
                    setTool(id)
                  }}
                >
                  <Icon />
                  {label}
                </Button>
              )
            })}
          </nav>
          {busy && (
            <p role="status" className="text-muted-foreground flex items-center gap-2 text-xs">
              <Loader2 className="size-3 animate-spin" />
              {busy}
            </p>
          )}
          <div className="ml-auto flex shrink-0 items-center gap-1">
            <IconButton
              icon={Undo2}
              aria-label="Undo"
              title="Undo (Ctrl+Z)"
              disabled={past.length === 0 || busy !== null}
              onClick={undo}
            />
            <Button size="sm" className="ml-1" disabled={busy !== null} onClick={() => void cut()}>
              {as === 'puppet' ? 'Make puppet' : 'Cut out'}
            </Button>
          </div>
        </header>
        {error && (
          <p role="alert" className="bg-muted shrink-0 border-b px-4 py-2 text-sm">
            {error}
          </p>
        )}
        <CameraContext value={camera}>
          <div className={cn('flex min-h-0 flex-1', busy && 'cursor-progress')}>
            <PuppetViewport
              label="Picture"
              picture={picture}
              model={model}
              pose={pose}
              overlay={overlay}
              tool={
                busy
                  ? { cursor: 'progress' }
                  : {
                      cursor: 'crosshair',
                      ...((tool === 'paint' || tool === 'erase') && { brush: size }),
                      onDown: ({ at }) => {
                        if (tool === 'joint') {
                          changePart(part.id, { joint: pixel(at) })
                          return
                        }
                        if (tool === 'pick' || tool === 'lasso') {
                          drag.current = { from: at, points: [] }
                          return
                        }
                        clicks.current = null
                        const mask = { ...blank, pixels: part.picked.slice() }
                        const paint = startStroke(
                          mask,
                          {
                            mode: tool,
                            amount: 255,
                            color: '#ffffff',
                            angle: 0,
                            size,
                            opacity: 1,
                            hardness: 0.85,
                          },
                          frame,
                        )
                        stroke.current = { mask, paint }
                        paint(strokeAt(at))
                        redraw((count) => count + 1)
                      },
                      onDrag: ({ at }) => {
                        if (tool === 'joint') changePart(part.id, { joint: pixel(at) }, false)
                        stroke.current?.paint(strokeAt(at))
                        drag.current?.points.push(at)
                        redraw((count) => count + 1)
                      },
                      onUp: ({ at, add, lens }) => {
                        if (stroke.current) {
                          const { pixels } = stroke.current.mask
                          stroke.current = null
                          changePart(part.id, { picked: pixels })
                        }
                        const dragged = drag.current
                        drag.current = null
                        if (!dragged) return
                        const far = Math.hypot(at[0] - dragged.from[0], at[1] - dragged.from[1])
                        if (tool === 'lasso') enclose(dragged.points, add)
                        else if (far * lens.scale > 6) {
                          const [a, b] = [share(dragged.from), share(at)]
                          clicks.current = null
                          void pick([
                            { at: [Math.min(a[0], b[0]), Math.min(a[1], b[1])], label: 2 },
                            { at: [Math.max(a[0], b[0]), Math.max(a[1], b[1])], label: 3 },
                          ])
                        } else void pick([{ at: share(at), label: add ? 0 : 1 }])
                      },
                    }
              }
            />
            <StepPanel
              hint={
                {
                  pick: 'Click a part or drag a box round it. Shift+click takes away.',
                  paint: 'Paint over the part.',
                  erase: 'Paint away what doesn’t belong to the part.',
                  lasso: 'Draw round the part. Hold Shift to take away.',
                  joint: 'Click where the part turns, such as the shoulder of an arm.',
                }[tool]
              }
            >
              <InspectorRow label="Makes">
                {(labelId) => (
                  <SelectControl
                    options={[
                      { value: 'layers', label: 'Layers' },
                      { value: 'puppet', label: 'A puppet' },
                    ]}
                    value={as}
                    labelledBy={labelId}
                    onChange={(next) => {
                      setAs(next)
                      if (next === 'layers' && tool === 'joint') setTool('pick')
                    }}
                    triggerClassName={cn(PANEL_FIELD, 'h-7 w-full max-w-none text-xs')}
                  />
                )}
              </InspectorRow>
              <SwitchRow label="Fill behind" checked={fill} onChange={setFill} />
              {(tool === 'paint' || tool === 'erase') && (
                <InspectorRow label="Brush">
                  {(labelId) => (
                    <ValueSlider
                      min={2}
                      max={Math.round(Math.max(...frame) / 2)}
                      step={1}
                      floor={1}
                      suffix="px"
                      value={size}
                      labelledBy={labelId}
                      onChange={setSize}
                    />
                  )}
                </InspectorRow>
              )}
              <PanelGroup
                title="Parts, front to back"
                action={
                  <IconButton
                    icon={Plus}
                    aria-label="Add part"
                    title="Add part"
                    onClick={() => {
                      const id = Math.max(...parts.map((one) => one.id)) + 1
                      clicks.current = null
                      change((all) => [
                        {
                          id,
                          name: `Part ${id}`,
                          picked: blank.pixels,
                          joint: [frame[0] / 2, frame[1] / 2],
                          // Parts mostly hang on the body, which is cut first
                          parent: all.at(-1)?.id,
                        },
                        ...all,
                      ])
                      setChosen(id)
                    }}
                  />
                }
              >
                <ul className="flex flex-col gap-0.5">
                  {parts.map((one, index) => (
                    <li
                      key={one.id}
                      className={cn(
                        'flex items-center gap-1 rounded-md pl-2',
                        one.id === part.id && 'bg-accent',
                      )}
                    >
                      <button
                        type="button"
                        aria-label={`Pick ${one.name}`}
                        aria-pressed={one.id === part.id}
                        onClick={() => {
                          clicks.current = null
                          setChosen(one.id)
                        }}
                        className="focus-visible:ring-ring/50 flex size-6 shrink-0 items-center justify-center rounded outline-none focus-visible:ring-2"
                      >
                        <span
                          className="size-3 rounded-full"
                          style={{ backgroundColor: colorOf(one.id) }}
                        />
                      </button>
                      <div className="min-w-0 flex-1" onFocus={() => setChosen(one.id)}>
                        <NameField
                          text={one.name}
                          label="Part name"
                          onRename={(text) => changePart(one.id, { name: text })}
                        />
                      </div>
                      <IconButton
                        icon={ArrowUp}
                        aria-label={`Bring ${one.name} forward`}
                        title="Forward"
                        disabled={index === 0}
                        onClick={() => change((all) => moved(all, index, index - 1))}
                      />
                      <IconButton
                        icon={ArrowDown}
                        aria-label={`Send ${one.name} back`}
                        title="Back"
                        disabled={index === parts.length - 1}
                        onClick={() => change((all) => moved(all, index, index + 1))}
                      />
                      <IconButton
                        icon={Trash2}
                        aria-label={`Remove ${one.name}`}
                        title="Remove"
                        disabled={parts.length === 1}
                        onClick={() =>
                          change((all) =>
                            all.flatMap((other) =>
                              other.id === one.id
                                ? []
                                : [
                                    other.parent === one.id
                                      ? { ...other, parent: one.parent }
                                      : other,
                                  ],
                            ),
                          )
                        }
                      />
                    </li>
                  ))}
                </ul>
              </PanelGroup>
              {as === 'puppet' && parts.length > 1 && (
                <InspectorRow label="Hangs on">
                  {(labelId) => (
                    <SelectControl
                      options={[
                        { value: NO_PARENT, label: 'Nothing' },
                        ...parts
                          .filter(({ id }) => !hangsOn(parts, id, part.id))
                          .map((one) => ({ value: String(one.id), label: one.name })),
                      ]}
                      value={part.parent === undefined ? NO_PARENT : String(part.parent)}
                      labelledBy={labelId}
                      onChange={(next) =>
                        changePart(part.id, {
                          parent: next === NO_PARENT ? undefined : Number(next),
                        })
                      }
                      triggerClassName={cn(PANEL_FIELD, 'h-7 w-full max-w-none text-xs')}
                    />
                  )}
                </InspectorRow>
              )}
            </StepPanel>
          </div>
        </CameraContext>
      </DialogContent>
    </Dialog>
  )
}

const moved = (parts: CutPart[], from: number, to: number) => {
  const next = [...parts]
  next.splice(to, 0, ...next.splice(from, 1))
  return next
}

/** Whether a part is another, or hangs on it, also through others. */
function hangsOn(parts: readonly CutPart[], id: number, other: number): boolean {
  const seen = new Set<number>()
  for (let at: number | undefined = id; at !== undefined && !seen.has(at);) {
    if (at === other) return true
    seen.add(at)
    at = parts.find((part) => part.id === at)?.parent
  }
  return false
}
