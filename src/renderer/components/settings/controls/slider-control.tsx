import { cn } from '@/lib/utils'

interface SliderControlProps {
  min: number
  max: number
  step?: number
  value: number
  onChange: (value: number) => void
  suffix?: string
  /** Classes for the range input; it is `w-24` by default. */
  className?: string
}

export function SliderControl({
  min,
  max,
  step,
  value,
  onChange,
  suffix,
  className,
}: SliderControlProps) {
  return (
    <div className="flex items-center gap-3">
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className={cn('accent-primary w-24', className)}
      />
      <span className="text-muted-foreground w-10 text-right text-xs">
        {value}
        {suffix}
      </span>
    </div>
  )
}
