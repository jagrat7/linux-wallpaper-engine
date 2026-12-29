import { SelectControl } from '@/components/settings/controls/select-control'
import { cn } from '@/lib/utils'
import { InspectorRow } from './inspector-row'
import type { MotionTabProps } from './motion-panel'
import { PANEL_FIELD } from './number-field'
import { SwitchRow } from './switch-row'

const TRIGGER = cn(PANEL_FIELD, 'h-7 w-full max-w-none text-xs')

export function RootBone({ layer, motion, update }: MotionTabProps) {
  const NONE = 'none'
  const { root } = motion
  const bones = layer.rig?.bones ?? []
  return (
    <div className="max-w-sm space-y-1.5 text-xs">
      <p className="text-muted-foreground pb-1">
        A bone that carries the whole body, so a walk moves the model through the scene
      </p>
      <InspectorRow label="Bone">
        {(labelId) => (
          <SelectControl
            labelledBy={labelId}
            options={[
              { value: NONE, label: 'None' },
              ...bones.map((name, index) => ({
                value: String(index),
                label: name || `Bone ${index + 1}`,
              })),
            ]}
            value={root ? String(root.bone) : NONE}
            onChange={(value) =>
              update((current) => ({
                ...current,
                root:
                  value === NONE
                    ? undefined
                    : { position: true, rotation: true, ...current.root, bone: Number(value) },
              }))
            }
            triggerClassName={TRIGGER}
          />
        )}
      </InspectorRow>
      {root && (
        <>
          <SwitchRow
            label="Moves the model"
            checked={root.position}
            onChange={(position) => update((c) => ({ ...c, root: { ...root, position } }))}
          />
          <SwitchRow
            label="Turns the model"
            checked={root.rotation}
            onChange={(rotation) => update((c) => ({ ...c, root: { ...root, rotation } }))}
          />
        </>
      )}
    </div>
  )
}
