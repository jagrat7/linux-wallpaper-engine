import { NumberField } from './number-field'

interface ValueSliderProps {
  min: number
  max: number
  step: number
  value: number
  onChange: (value: number) => void
  /** The id of the label that names the slider and its field. */
  labelledBy: string
  suffix?: string
  /** The lowest value the field takes when typed in; the slider's own range is not a limit. */
  floor?: number
  /** The highest value the field takes when typed in. */
  ceiling?: number
}

/** A slider with its value in a field beside it, to drag roughly or type exactly. */
export function ValueSlider({
  min,
  max,
  step,
  value,
  onChange,
  labelledBy,
  suffix,
  floor,
  ceiling,
}: ValueSliderProps) {
  return (
    <div className="flex min-w-0 flex-1 items-center gap-2">
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        aria-labelledby={labelledBy}
        className="accent-primary h-4 min-w-0 flex-1"
      />
      <NumberField
        value={value}
        onChange={onChange}
        labelledBy={labelledBy}
        step={step}
        suffix={suffix}
        min={floor}
        max={ceiling}
        className="w-14 shrink-0"
      />
    </div>
  )
}
