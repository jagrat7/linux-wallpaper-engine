import { useContext } from 'react'
import { useAtomValue } from '@effect/atom-react'
import { Bone, Trash2 } from 'lucide-react'
import { MAKER_BONE_PHYSICS, type MakerBone, type MakerLayer } from '@wallpaperx/contracts/maker'
import { SelectControl } from '@/components/settings/controls/select-control'
import { Button } from '@/components/ui/button'
import { IconButton } from '@/components/ui/icon-button'
import type { MakerChange } from '@/hooks/use-maker-editor'
import { changeBones, changeLayer, removeBone } from '@/lib/maker'
import { dataOf, rpcQuery } from '@/lib/rpc'
import { cn } from '@/lib/utils'
import { BoneContext } from './bone-context'
import { InspectorRow } from './inspector-row'
import { PANEL_FIELD } from './number-field'
import { PuppetButton } from './puppet/puppet-button'
import { ValueSlider } from './value-slider'

const PHYSICS_LABELS: Record<MakerBone['physics'], string> = {
  none: 'None',
  spring: 'Springy',
  hang: 'Hangs down',
}
const PHYSICS_OPTIONS = MAKER_BONE_PHYSICS.map((value) => ({ value, label: PHYSICS_LABELS[value] }))

interface BoneSettingsProps {
  layer: MakerLayer & { kind: 'image' }
  change: MakerChange
}

/** Bones that make a picture move: a button to place them on the canvas, and how each one moves. */
export function BoneSettings({ layer, change }: BoneSettingsProps) {
  const { editing, edit } = useContext(BoneContext)
  // A bone that moves by itself came with the same version of the renderer as animated models
  const canSwing = useAtomValue(rpcQuery('maker.snapshot'), dataOf)?.canAnimateModels ?? false
  const placing = editing?.layerId === layer.id
  const { bones = [], seconds = 0 } = layer.skeleton ?? {}
  const bone = placing ? bones.find(({ id }) => id === editing.bone) : undefined
  const update = (field: string, changed: Partial<MakerBone>) =>
    bone &&
    change(
      (current) =>
        changeBones(current, layer.id, (all) =>
          all.map((one) => (one.id === bone.id ? { ...one, ...changed } : one)),
        ),
      { group: `${layer.id}:bone${bone.id}:${field}` },
    )

  const sliders =
    bone &&
    ([
      { label: 'Swing', field: 'swing', min: 0, max: 90, step: 1, suffix: '°' },
      { label: 'Swings a loop', field: 'times', min: 1, max: 8, step: 1 },
      { label: 'Delay', field: 'delay', min: 0, max: 1, step: 0.05 },
      { label: 'Reach', field: 'reach', min: 1, max: Math.max(...layer.size), step: 1 },
    ] as const)

  return (
    <div className="border-border/60 mb-2 border-b pb-2">
      <Button
        size="xs"
        variant={placing ? 'secondary' : 'ghost'}
        aria-pressed={placing}
        onClick={() => edit(placing ? null : { layerId: layer.id, bone: null })}
      >
        <Bone />
        {placing ? 'Done with bones' : bones.length > 0 ? 'Edit bones' : 'Add bones'}
      </Button>
      {!placing && <PuppetButton layerId={layer.id} label="Make a puppet" />}
      {placing && !bone && (
        <p className="text-muted-foreground px-1 py-1 text-xs">
          {bones.length > 0
            ? 'Pick a bone to change it, or drag to place another'
            : 'Drag across what should move, from where it turns to its end'}
        </p>
      )}
      {bones.length > 0 && (
        <InspectorRow label="Loop">
          {(labelId) => (
            <ValueSlider
              min={0.5}
              max={20}
              step={0.5}
              floor={0.5}
              ceiling={60}
              suffix="s"
              value={seconds}
              labelledBy={labelId}
              onChange={(next) =>
                change(
                  (current) =>
                    changeLayer(current, layer.id, (picture) =>
                      picture.kind === 'image' && picture.skeleton
                        ? { ...picture, skeleton: { ...picture.skeleton, seconds: next } }
                        : picture,
                    ),
                  { group: `${layer.id}:loop` },
                )
              }
            />
          )}
        </InspectorRow>
      )}
      {bone && sliders && (
        <div role="group" aria-label={bone.name} className="mt-1">
          <div className="flex items-center gap-2 pl-1">
            <span className="min-w-0 flex-1 truncate text-xs font-medium">{bone.name}</span>
            <IconButton
              icon={Trash2}
              size="sm"
              className="hover:text-destructive"
              aria-label={`Remove ${bone.name}`}
              title="Remove"
              onClick={() => change((current) => removeBone(current, layer.id, bone.id))}
            />
          </div>
          {sliders.map(({ field, label, ...range }) => (
            <InspectorRow key={field} label={label}>
              {(labelId) => (
                <ValueSlider
                  {...range}
                  floor={range.min}
                  {...(field === 'times' || field === 'delay' ? { ceiling: range.max } : {})}
                  value={bone[field]}
                  labelledBy={labelId}
                  onChange={(value) =>
                    update(field, { [field]: field === 'times' ? Math.round(value) : value })
                  }
                />
              )}
            </InspectorRow>
          ))}
          {canSwing && (
            <InspectorRow label="By itself">
              {(labelId) => (
                <SelectControl
                  options={PHYSICS_OPTIONS}
                  value={bone.physics}
                  labelledBy={labelId}
                  onChange={(value) => {
                    const physics = MAKER_BONE_PHYSICS.find((candidate) => candidate === value)
                    if (physics) update('physics', { physics })
                  }}
                  triggerClassName={cn(PANEL_FIELD, 'h-7 w-full max-w-none text-xs')}
                />
              )}
            </InspectorRow>
          )}
        </div>
      )}
    </div>
  )
}
