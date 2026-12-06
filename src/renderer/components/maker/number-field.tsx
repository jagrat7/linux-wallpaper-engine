import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'

const NUMBER_INPUT = 'h-7 px-2 text-xs tabular-nums'

/** A number field that only reports finite numbers, so a half-typed value never reaches a save. */
export function NumberField({
  value,
  onChange,
  label,
  className,
}: {
  value: number
  onChange: (value: number) => void
  label: string
  className?: string
}) {
  return (
    <Input
      type="number"
      step="any"
      defaultValue={value}
      key={value}
      onBlur={(event) => {
        const next = Number(event.target.value)
        if (event.target.value.trim() !== '' && Number.isFinite(next) && next !== value) {
          onChange(next)
        }
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur()
      }}
      aria-label={label}
      className={cn(NUMBER_INPUT, className ?? 'w-20')}
    />
  )
}
