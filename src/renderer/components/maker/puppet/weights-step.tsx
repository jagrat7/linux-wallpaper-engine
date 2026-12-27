import { useRef, useState } from 'react'
import { autoWeights } from '@wallpaperx/puppet/mesh'
import { boneId, restSkeleton } from '@wallpaperx/puppet/skeleton'
import { Button } from '@/components/ui/button'
import { SelectControl } from '@/components/settings/controls/select-control'
import {
  editBody,
  islandName,
  islands,
  paintWeights,
  type Point,
  type WeightBrush,
} from '@/lib/puppet-edit'
import { cn } from '@/lib/utils'
import { InspectorRow } from '../inspector-row'
import { PANEL_FIELD } from '../number-field'
import { ValueSlider } from '../value-slider'
import { BoneList, drawBones, nearest } from './bones'
import { boneColor } from './mesh-view'
import { PuppetViewport } from './puppet-viewport'
import { restPose } from './rest-pose'
import { StepPanel } from './step-panel'
import { PanelGroup } from './panel-group'
import type { StepProps } from './puppet-editor'

const MODES = [
  { mode: 'add', label: 'Give' },
  { mode: 'subtract', label: 'Take' },
  { mode: 'smooth', label: 'Smooth' },
] as const

/** Which bone moves which part of the picture, each in the color of its bone. */
export function WeightsStep({ editing, picture, bone, onBone }: StepProps) {
  const { source, edit, model } = editing
  const body = source.puppet
  const longest = Math.max(picture.width, picture.height)
  const [brush, setBrush] = useState<WeightBrush>({
    mode: 'add',
    size: Math.round(longest / 8),
    strength: 0.5,
  })
  const [island, setIsland] = useState('all')
  const painting = useRef<Point | null>(null)
  const rest = restSkeleton({ ...body, referencepose: [] })
  const places = body.bones.map(({ origin }): Point => [origin[0], origin[1]])
  const index = body.bones.findIndex((one, at) => boneId(one, at) === bone)

  const [mesh] = model.meshes
  const { joints = [], weights = [] } = mesh
  const colors = new Float32Array(mesh.positions.length)
  for (let slot = 0; slot < joints.length; slot++) {
    const color = boneColor(joints[slot])
    for (let part = 0; part < 3; part++) {
      colors[Math.floor(slot / 4) * 3 + part] += color[part] * weights[slot]
    }
  }
  const paint = (at: Point) => {
    if (bone === null) return
    painting.current = at
    edit(
      editBody((current) =>
        paintWeights(current, bone, at, brush, island === 'all' ? undefined : Number(island)),
      ),
      'paint',
    )
  }

  return (
    <>
      <PuppetViewport
        label="Weights"
        picture={picture}
        model={model}
        pose={restPose(editing)}
        colors={colors}
        tool={{
          cursor: 'crosshair',
          brush: brush.size,
          onDown: ({ at, lens }) => {
            const found = nearest(places, at, lens)
            // A press on another bone picks it; the picked one can be painted over
            if (found >= 0 && found !== index) onBone(boneId(body.bones[found], found))
            else paint(at)
          },
          onDrag: ({ at }) => {
            const last = painting.current
            if (!last || Math.hypot(at[0] - last[0], at[1] - last[1]) < brush.size / 10) return
            paint(at)
          },
          onUp: () => {
            painting.current = null
            editing.settle()
          },
        }}
        overlay={(context, lens) =>
          drawBones(context, lens, { world: rest.bind, parents: rest.parents, picked: index })
        }
      />
      <StepPanel hint="Pick a bone, then paint what moves with it.">
        <PanelGroup
          title="Bones"
          action={
            <Button size="xs" variant="ghost" onClick={() => edit(editBody(autoWeights))}>
              Share out again
            </Button>
          }
        >
          <BoneList body={body} picked={bone} onPick={onBone} />
        </PanelGroup>
        <PanelGroup title="Brush">
          <div role="group" aria-label="Brush mode" className="flex gap-1 px-1 pb-1">
            {MODES.map(({ mode, label }) => (
              <Button
                key={mode}
                size="xs"
                variant={brush.mode === mode ? 'default' : 'outline'}
                aria-pressed={brush.mode === mode}
                className="flex-1"
                onClick={() => setBrush({ ...brush, mode })}
              >
                {label}
              </Button>
            ))}
          </div>
          <InspectorRow label="Size">
            {(labelId) => (
              <ValueSlider
                min={4}
                max={longest}
                step={1}
                floor={1}
                suffix="px"
                value={brush.size}
                labelledBy={labelId}
                onChange={(size) => setBrush({ ...brush, size })}
              />
            )}
          </InspectorRow>
          <InspectorRow label="Strength">
            {(labelId) => (
              <ValueSlider
                min={5}
                max={100}
                step={1}
                floor={1}
                ceiling={100}
                suffix="%"
                value={Math.round(brush.strength * 100)}
                labelledBy={labelId}
                onChange={(percent) => setBrush({ ...brush, strength: percent / 100 })}
              />
            )}
          </InspectorRow>
          <InspectorRow label="Paint on">
            {(labelId) => (
              <SelectControl
                options={[
                  { value: 'all', label: 'Every part' },
                  ...islands(body).map((id, at) => ({
                    value: String(id),
                    label: islandName(body, id, at),
                  })),
                ]}
                value={island}
                labelledBy={labelId}
                onChange={setIsland}
                triggerClassName={cn(PANEL_FIELD, 'h-7 w-full max-w-none text-xs')}
              />
            )}
          </InspectorRow>
        </PanelGroup>
      </StepPanel>
    </>
  )
}
