import { Plus, Trash2 } from 'lucide-react'
import type { MakerAnimation, MakerPuppet } from '@wallpaperx/contracts/maker'
import { SelectControl } from '@/components/settings/controls/select-control'
import { Button } from '@/components/ui/button'
import { IconButton } from '@/components/ui/icon-button'
import { Switch } from '@/components/ui/switch'
import type { MakerChange } from '@/hooks/use-maker-editor'
import { addAnimation, changeAnimations } from '@/lib/maker'
import { cn } from '@/lib/utils'
import { InspectorRow } from './inspector-row'
import { PANEL_FIELD } from './number-field'
import { ValueSlider } from './value-slider'

interface PuppetAnimationsProps {
  layerId: number
  puppet: MakerPuppet
  change: MakerChange
}

/** The animations a puppet plays, in the order they are applied, and how each one plays. */
export function PuppetAnimations({ layerId, puppet, change }: PuppetAnimationsProps) {
  if (puppet.clips.length === 0) {
    return <p className="text-muted-foreground px-1 py-1 text-xs">This puppet has no animations</p>
  }
  const options = puppet.clips.map(({ id, name }) => ({ label: name, value: String(id) }))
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
      {puppet.animations.map(({ id, clip, rate, blend, additive }, index) => (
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
                value={String(clip)}
                labelledBy={labelId}
                onChange={(value) => update(id, { clip: Number(value) })}
                triggerClassName={cn(PANEL_FIELD, 'h-7 w-full max-w-none text-xs')}
              />
            )}
          </InspectorRow>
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
