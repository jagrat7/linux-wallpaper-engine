import { useRef, useState } from 'react'
import { Brush, Eraser } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { SelectControl } from '@/components/settings/controls/select-control'
import { islandName, islands, setMask, type Point } from '@/lib/puppet-edit'
import { blankMask, maskFrom, maskImage, startStroke, type Mask } from '@/lib/mask-brush'
import { cn } from '@/lib/utils'
import { InspectorRow } from '../inspector-row'
import { PANEL_FIELD } from '../number-field'
import { SwitchRow } from '../switch-row'
import { ValueSlider } from '../value-slider'
import { PickList } from './pick-list'
import { PuppetViewport } from './puppet-viewport'
import { restPose } from './rest-pose'
import { StepPanel } from './step-panel'
import { PanelGroup } from './panel-group'
import type { StepProps } from './puppet-editor'

const canvasFor = ({ width, height }: { width: number; height: number }) => {
  const canvas = Object.assign(document.createElement('canvas'), { width, height })
  return { canvas, context: canvas.getContext('2d', { willReadFrequently: true }) }
}

/** Parts that only show over others: a shadow on a face, or a pupil in an eye. */
export function MasksStep({ editing, picture, files }: StepProps) {
  const { source, edit, model } = editing
  const body = source.puppet
  const longest = Math.max(picture.width, picture.height)
  const pieces = islands(body)
  const [chosen, setChosen] = useState<number | null>(null)
  const [painting, setPainting] = useState(false)
  const [mode, setMode] = useState<'paint' | 'erase'>('paint')
  const [size, setSize] = useState(Math.round(longest / 10))
  // The painted picture, on a canvas the size of the mask, and which texture it came from
  const mask = useRef<Mask | null>(null)
  const shown = useRef<HTMLCanvasElement | null>(null)
  const loaded = useRef<string | null>(null)
  const [, redraw] = useState(0)
  const stroke = useRef<ReturnType<typeof startStroke> | null>(null)

  const piece = chosen ?? pieces[0]
  const own = body.vertexislands?.find(({ id }) => id === piece)
  const clip = body.clippingmasks?.find(({ id }) => id === own?.clippingmaskid)
  const clipped = new Set(
    (body.vertexislands ?? []).flatMap(({ id, clippingmaskid }) => (clippingmaskid ? [id] : [])),
  )
  const frame: Point = [picture.width, picture.height]

  const show = () => {
    if (!mask.current) return
    const { canvas, context } = canvasFor(mask.current)
    const area = { x: 0, y: 0, width: mask.current.width, height: mask.current.height }
    context?.putImageData(maskImage(mask.current, area, true), 0, 0)
    shown.current = canvas
    redraw((count) => count + 1)
  }
  const load = async (texture: string) => {
    loaded.current = texture
    mask.current = blankMask(frame)
    show()
    const data = texture && (await files.readTexture(texture))
    if (!data || loaded.current !== texture || !mask.current) return
    const image = new Image()
    image.src = data
    await image.decode()
    const { context } = canvasFor(mask.current)
    context?.drawImage(image, 0, 0, mask.current.width, mask.current.height)
    const pixels = context?.getImageData(0, 0, mask.current.width, mask.current.height).data
    if (pixels) mask.current = maskFrom(mask.current, pixels)
    show()
  }
  const save = async () => {
    if (!mask.current) return
    const { canvas, context } = canvasFor(mask.current)
    const area = { x: 0, y: 0, width: mask.current.width, height: mask.current.height }
    context?.putImageData(maskImage(mask.current, area), 0, 0)
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'))
    const texture =
      blob && (await files.saveMask(new File([blob], 'clip.png', { type: blob.type })))
    if (!texture) return
    loaded.current = texture
    edit(setMask(piece, { texture }), `mask${piece}`)
  }
  const start = (id: number) => {
    setChosen(id)
    const island = body.vertexislands?.find((one) => one.id === id)
    const texture = body.clippingmasks?.find((one) => one.id === island?.clippingmaskid)?.texture
    setPainting(false)
    shown.current = null
    void load(texture ?? '')
  }
  // A stroke's points count from the picture's middle with Y down, as on the scene's canvas
  const flip = ([x, y]: Point): Point => [x, -y]

  const faint = new Set(
    (model.meshes[0].parts ?? []).flatMap(({ first }, index) => {
      const vertex = editing.sources[model.meshes[0].indices[first]]
      return clipped.has(body.vertices[vertex]?.vertexisland ?? 0) ? [index] : []
    }),
  )

  return (
    <>
      <PuppetViewport
        label="Masks"
        picture={picture}
        model={model}
        pose={restPose(editing)}
        faint={faint}
        tool={
          painting
            ? {
                cursor: 'crosshair',
                brush: size,
                onDown: ({ at }) => {
                  if (!mask.current) return
                  stroke.current = startStroke(
                    mask.current,
                    {
                      mode,
                      amount: 255,
                      color: '#ffffff',
                      angle: 0,
                      size,
                      opacity: 1,
                      hardness: 0.8,
                    },
                    frame,
                  )
                  stroke.current(flip(at))
                  show()
                },
                onDrag: ({ at }) => {
                  stroke.current?.(flip(at))
                  show()
                },
                onUp: () => {
                  if (!stroke.current) return
                  stroke.current = null
                  void save()
                },
              }
            : {
                onDown: ({ at }) => {
                  const face = body.faces.findLast((corners) => {
                    const inside = corners.map((vertex) => body.vertices[vertex].position)
                    const side = (a: readonly number[], b: readonly number[]) =>
                      (b[0] - a[0]) * (at[1] - a[1]) - (b[1] - a[1]) * (at[0] - a[0])
                    const turns = inside.map((corner, index) =>
                      side(corner, inside[(index + 1) % 3]),
                    )
                    return turns.every((turn) => turn >= 0) || turns.every((turn) => turn <= 0)
                  })
                  if (face) start(body.vertices[face[0]].vertexisland ?? 0)
                },
              }
        }
        overlay={(context, lens) => {
          if (shown.current && (clip || painting)) {
            const [x, y] = lens.onCanvas([-picture.width / 2, picture.height / 2])
            context.globalAlpha = 0.55
            context.drawImage(
              shown.current,
              x,
              y,
              picture.width * lens.scale,
              picture.height * lens.scale,
            )
            context.globalAlpha = 1
          }
          context.beginPath()
          for (const face of body.faces) {
            if ((body.vertices[face[0]].vertexisland ?? 0) !== piece) continue
            face.forEach((vertex, corner) => {
              const [x, y] = body.vertices[vertex].position
              context[corner ? 'lineTo' : 'moveTo'](...lens.onCanvas([x, y]))
            })
            context.closePath()
          }
          context.strokeStyle = '#ffd166'
          context.lineWidth = 1
          context.stroke()
        }}
      />
      <StepPanel hint="Pick a part, then paint the places it shows over. The scene shows it clipped.">
        <PanelGroup title="Parts">
          <PickList
            label="Parts"
            picked={piece}
            onPick={start}
            rows={pieces.map((id, index) => ({
              id,
              name: islandName(body, id, index),
              ...(clipped.has(id) && { note: 'Clipped' }),
            }))}
          />
        </PanelGroup>
        <div className="flex gap-1 px-1">
          <Button
            size="sm"
            variant={painting ? 'default' : 'outline'}
            className="flex-1"
            aria-pressed={painting}
            onClick={() => {
              if (loaded.current === null) void load(clip?.texture ?? '')
              setPainting(!painting)
            }}
          >
            <Brush />
            {painting ? 'Stop painting' : clip ? 'Paint mask' : 'Clip this part'}
          </Button>
          {clip && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                edit(setMask(piece, null))
                void load('')
                setPainting(false)
              }}
            >
              Stop clipping
            </Button>
          )}
        </div>
        {painting && (
          <PanelGroup title="Brush">
            <InspectorRow label="Does">
              {(labelId) => (
                <SelectControl
                  options={[
                    { value: 'paint', label: 'Paint' },
                    { value: 'erase', label: 'Erase' },
                  ]}
                  value={mode}
                  labelledBy={labelId}
                  onChange={setMode}
                  triggerClassName={cn(PANEL_FIELD, 'h-7 w-full max-w-none text-xs')}
                />
              )}
            </InspectorRow>
            <InspectorRow label="Size">
              {(labelId) => (
                <ValueSlider
                  min={2}
                  max={longest}
                  step={1}
                  floor={1}
                  suffix="px"
                  value={size}
                  labelledBy={labelId}
                  onChange={setSize}
                />
              )}
            </InspectorRow>
            <Button
              size="xs"
              variant="ghost"
              className="self-start"
              onClick={() => {
                mask.current = blankMask(frame)
                show()
                void save()
              }}
            >
              <Eraser />
              Clear
            </Button>
          </PanelGroup>
        )}
        {clip && (
          <PanelGroup title="Clipping">
            <SwitchRow
              label="Outside instead"
              checked={clip.invert ?? false}
              onChange={(invert) => edit(setMask(piece, { invert }))}
            />
            <SwitchRow
              label="Hide painted parts"
              checked={clip.hidemaskgeometry ?? false}
              onChange={(hidemaskgeometry) => edit(setMask(piece, { hidemaskgeometry }))}
            />
            <SwitchRow
              label="Brighten"
              checked={own?.clippingmaskblendmode === 'additive'}
              onChange={(additive) => edit(setMask(piece, { additive }))}
            />
          </PanelGroup>
        )}
      </StepPanel>
    </>
  )
}
