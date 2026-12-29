import { SelectControl } from '@/components/settings/controls/select-control'
import { cn } from '@/lib/utils'
import { InspectorRow } from './inspector-row'
import { PANEL_FIELD } from './number-field'

const TRIGGER = cn(PANEL_FIELD, 'h-7 w-full max-w-none text-xs')

export function MotionChoice<V extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string
  options: { value: V; label: string }[]
  value: V
  onChange: (value: V) => void
}) {
  return (
    <InspectorRow label={label}>
      {(labelId) => (
        <SelectControl
          options={options}
          value={value}
          labelledBy={labelId}
          onChange={(next) => {
            const picked = options.find((option) => option.value === next)
            if (picked) onChange(picked.value)
          }}
          triggerClassName={TRIGGER}
        />
      )}
    </InspectorRow>
  )
}
