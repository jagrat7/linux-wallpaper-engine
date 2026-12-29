import type { MakerMotion, MakerMotionSource } from '@wallpaperx/contracts/maker-motion'
import { SelectControl } from '@/components/settings/controls/select-control'
import { parametersOf } from '@/lib/maker-motion'
import { cn } from '@/lib/utils'
import { InspectorRow } from './inspector-row'
import { PANEL_FIELD } from './number-field'
import { ValueSlider } from './value-slider'

interface MotionStartProps {
  motion: MakerMotion
  source: MakerMotionSource
  onChange: (source: MakerMotionSource) => void
}

/** Where a state machine starts on this layer, and the values its blends begin with. */
export function MotionStart({ motion, source, onChange }: MotionStartProps) {
  const machine =
    source.kind === 'machine' ? motion.machines.find(({ id }) => id === source.id) : undefined
  return (
    <>
      {machine && (
        <InspectorRow label="Starts at">
          {(labelId) => (
            <SelectControl
              options={machine.targets.map(({ id, name }) => ({ value: String(id), label: name }))}
              value={String(source.target ?? machine.initial)}
              labelledBy={labelId}
              onChange={(value) => onChange({ ...source, target: Number(value) })}
              triggerClassName={cn(PANEL_FIELD, 'h-7 w-full max-w-none text-xs')}
            />
          )}
        </InspectorRow>
      )}
      {parametersOf(motion, source.kind, source.id).map(({ id, name, min, max, initial }) => {
        const value = source.parameters?.[id]
        return (
          <InspectorRow
            key={id}
            label={name}
            onReset={
              value === undefined
                ? undefined
                : () => {
                    const { [String(id)]: _, ...parameters } = source.parameters ?? {}
                    onChange({ ...source, parameters })
                  }
            }
          >
            {(labelId) => (
              <ValueSlider
                min={min}
                max={max}
                floor={min}
                ceiling={max}
                step={(max - min) / 100 || 0.01}
                value={value ?? initial}
                labelledBy={labelId}
                onChange={(next) =>
                  onChange({ ...source, parameters: { ...source.parameters, [id]: next } })
                }
              />
            )}
          </InspectorRow>
        )
      })}
    </>
  )
}
