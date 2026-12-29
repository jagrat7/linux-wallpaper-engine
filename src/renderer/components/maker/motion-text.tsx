import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { InspectorRow } from './inspector-row'
import { PANEL_FIELD } from './number-field'

export function MotionText({
  label,
  value,
  placeholder,
  onChange,
}: {
  label: string
  value: string
  placeholder?: string
  onChange: (value: string) => void
}) {
  return (
    <InspectorRow label={label}>
      {(labelId) => (
        <Input
          key={value}
          defaultValue={value}
          placeholder={placeholder}
          aria-labelledby={labelId}
          onBlur={(event) => {
            if (event.target.value !== value) onChange(event.target.value)
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.currentTarget.blur()
          }}
          className={cn(PANEL_FIELD, 'h-7 text-xs')}
        />
      )}
    </InspectorRow>
  )
}
