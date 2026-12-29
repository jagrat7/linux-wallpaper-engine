import { Plus, Trash2 } from 'lucide-react'
import { useAtomValue } from '@effect/atom-react'
import { MAKER_BLEND_TIME, type MakerAnimation, type MakerRig } from '@wallpaperx/contracts/maker'
import type { MakerMotion } from '@wallpaperx/contracts/maker-motion'
import { SelectControl } from '@/components/settings/controls/select-control'
import { Button } from '@/components/ui/button'
import { IconButton } from '@/components/ui/icon-button'
import { Switch } from '@/components/ui/switch'
import type { MakerChange } from '@/hooks/use-maker-editor'
import { addAnimation, changeAnimations } from '@/lib/maker'
import { dataOf, rpcQuery } from '@/lib/rpc'
import { cn } from '@/lib/utils'
import { InspectorRow } from './inspector-row'
import { FrameHold } from './frame-hold'
import { MotionStart } from './motion-start'
import { PANEL_FIELD } from './number-field'
import { ValueSlider } from './value-slider'

interface PuppetAnimationsProps {
  layerId: number
  rig: MakerRig
  /** What a 3D model can play besides its animations: blends and state machines. */
  motion?: MakerMotion
  change: MakerChange
}

/** The animations a layer plays, in the order they are applied, and how each one plays. */
export function PuppetAnimations({ layerId, rig, motion, change }: PuppetAnimationsProps) {
  // The fades and held frames came with the same version of the renderer
  const canFade = useAtomValue(rpcQuery('maker.snapshot'), dataOf)?.canAnimateModels ?? false
  if (rig.clips.length === 0) {
    return <p className="text-muted-foreground px-1 py-1 text-xs">This puppet has no animations</p>
  }
  const options = [
    ...rig.clips.map(({ id, name }) => ({ label: name, value: String(id) })),
    ...(motion?.blends ?? []).map(({ id, name }) => ({
      label: `${name} (blend)`,
      value: `blend:${id}`,
    })),
    ...(motion?.machines ?? []).map(({ id, name }) => ({
      label: `${name} (state machine)`,
      value: `machine:${id}`,
    })),
  ]
  const update = (id: number, edit: Partial<MakerAnimation>) =>
    change(
      (document) =>
        changeAnimations(document, layerId, (animations) =>
          animations.map((animation) =>
            animation.id === id ? { ...animation, ...edit } : animation,
          ),
        ),
      // A slider drag is one undo step
      { group: `${layerId}:${id}:${Object.keys(edit).join()}` },
    )

  return (
    <div className="border-border/60 mb-2 border-b pb-2">
      {rig.animations.map(({ id, clip, source, rate, blend, additive, frame, ...fade }, index) => (
        <div key={id} role="group" aria-label={`Animation ${index + 1}`} className="mb-2">
          <InspectorRow
            label="Animation"
            trailing={
              <IconButton
                icon={Trash2}
                size="sm"
                className="hover:text-destructive"
                aria-label={`Remove animation ${index + 1}`}
                title="Remove"
                onClick={() =>
                  change((document) =>
                    changeAnimations(document, layerId, (animations) =>
                      animations.filter((animation) => animation.id !== id),
                    ),
                  )
                }
              />
            }
          >
            {(labelId) => (
              <SelectControl
                options={options}
                value={source ? `${source.kind}:${source.id}` : String(clip)}
                labelledBy={labelId}
                onChange={(value) => {
                  const [kind, part] = value.split(':')
                  update(
                    id,
                    part === undefined
                      ? { clip: Number(kind), source: undefined, frame: undefined }
                      : {
                          source: {
                            kind: kind === 'blend' ? 'blend' : 'machine',
                            id: Number(part),
                          },
                          frame: undefined,
                        },
                  )
                }}
                triggerClassName={cn(PANEL_FIELD, 'h-7 w-full max-w-none text-xs')}
              />
            )}
          </InspectorRow>
          {source && motion && (
            <MotionStart
              motion={motion}
              source={source}
              onChange={(next) => update(id, { source: next })}
            />
          )}
          <InspectorRow
            label="Speed"
            onReset={rate === 1 ? undefined : () => update(id, { rate: 1 })}
          >
            {(labelId) => (
              <ValueSlider
                min={0}
                max={3}
                step={0.01}
                value={rate}
                labelledBy={labelId}
                suffix="×"
                onChange={(next) => update(id, { rate: next })}
              />
            )}
          </InspectorRow>
          <InspectorRow
            label="Strength"
            onReset={blend === 1 ? undefined : () => update(id, { blend: 1 })}
          >
            {(labelId) => (
              <ValueSlider
                min={0}
                max={1}
                step={0.01}
                floor={0}
                ceiling={1}
                value={blend}
                labelledBy={labelId}
                onChange={(next) => update(id, { blend: next })}
              />
            )}
          </InspectorRow>
          <InspectorRow label="Add to others">
            {(labelId) => (
              <Switch
                checked={additive}
                onCheckedChange={(next) => update(id, { additive: next })}
                aria-labelledby={labelId}
                className="ml-auto"
              />
            )}
          </InspectorRow>
          {canFade && !source && (
            <>
              {(['blendIn', 'blendOut'] as const).map((end) => (
                <InspectorRow key={end} label={end === 'blendIn' ? 'Fade in' : 'Fade out'}>
                  {(labelId) => (
                    <Switch
                      checked={fade[end] ?? false}
                      onCheckedChange={(next) => update(id, { [end]: next })}
                      aria-labelledby={labelId}
                      className="ml-auto"
                    />
                  )}
                </InspectorRow>
              ))}
              {(fade.blendIn || fade.blendOut) && (
                <InspectorRow label="Fade time">
                  {(labelId) => (
                    <ValueSlider
                      min={0}
                      max={5}
                      step={0.05}
                      floor={0}
                      value={fade.blendTime ?? MAKER_BLEND_TIME}
                      labelledBy={labelId}
                      suffix="s"
                      onChange={(next) => update(id, { blendTime: next })}
                    />
                  )}
                </InspectorRow>
              )}
              <FrameHold
                frames={rig.clips.find(({ id: own }) => own === clip)?.frames}
                frame={frame}
                onChange={(next) => update(id, { frame: next })}
              />
            </>
          )}
        </div>
      ))}
      <Button
        size="xs"
        variant="ghost"
        onClick={() => change((document) => addAnimation(document, layerId))}
      >
        <Plus />
        Add animation
      </Button>
    </div>
  )
}
