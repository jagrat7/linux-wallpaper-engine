import { useState } from 'react'
import { Input } from '@/components/ui/input'

/** A number typed into the form; `onChange` hears only what is a number. */
export function VideoNumber({
  label,
  hint,
  value,
  onChange,
  ...input
}: {
  label: string
  hint?: string
  value: number
  onChange: (value: number) => void
  min: number
  max: number
  step?: number | 'any'
}) {
  const [text, setText] = useState(String(value))
  return (
    <label className="grid content-start gap-2 text-sm font-medium">
      {label}
      <Input
        {...input}
        type="number"
        required
        value={text}
        onChange={(event) => {
          setText(event.target.value)
          if (event.target.value.trim() && Number.isFinite(event.target.valueAsNumber)) {
            onChange(event.target.valueAsNumber)
          }
        }}
      />
      {hint && <span className="text-muted-foreground text-xs font-normal">{hint}</span>}
    </label>
  )
}
