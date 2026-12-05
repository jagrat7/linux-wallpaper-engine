import type { MakerEffectProperty, MakerValue } from '@wallpaperx/contracts/maker'
import { ColorControl } from '@/components/settings/controls/color-control'
import { SelectControl } from '@/components/settings/controls/select-control'
import { SliderControl } from '@/components/settings/controls/slider-control'
import { Switch } from '@/components/ui/switch'
import { hexToPropertyColor, propertyColorToHex } from '@/lib/utils'
import { NumberField } from './number-field'

interface EffectPropertyControlProps {
  property: MakerEffectProperty
  value: MakerValue
  onChange: (value: MakerValue) => void
}

/** The control an effect property's catalog type asks for, holding its current value. */
export function EffectPropertyControl({ property, value, onChange }: EffectPropertyControlProps) {
  switch (property.control) {
    case 'slider':
      return (
        <SliderControl
          min={property.min}
          max={property.max}
          step={property.step}
          value={Number(value)}
          onChange={onChange}
          className="w-28"
        />
      )
    case 'number':
      return <NumberField value={Number(value)} onChange={onChange} label={property.label} />
    case 'bool':
      return (
        <Switch
          checked={value === true || value === 1 || value === '1'}
          onCheckedChange={onChange}
          aria-label={property.label}
        />
      )
    case 'combo':
      return (
        <SelectControl
          options={property.options.map((option) => ({
            label: option.label,
            value: String(option.value),
          }))}
          value={String(value)}
          onChange={(next) => onChange(Number(next))}
          triggerClassName="h-7 w-36 text-xs"
        />
      )
    case 'color':
      return (
        <ColorControl
          value={propertyColorToHex(String(value))}
          onChange={(hex) => onChange(hexToPropertyColor(hex))}
        />
      )
    case 'vector': {
      const components = String(value).split(/\s+/).map(Number)
      return (
        <div className="flex gap-1">
          {Array.from({ length: property.size }, (_unused, index) => (
            <NumberField
              key={index}
              value={components[index] ?? 0}
              label={`${property.label} ${'xyzw'[index] ?? index + 1}`}
              className="w-16"
              onChange={(next) => {
                const updated = Array.from({ length: property.size }, (_, slot) =>
                  slot === index ? next : (components[slot] ?? 0),
                )
                onChange(updated.join(' '))
              }}
            />
          ))}
        </div>
      )
    }
    default:
      return null
  }
}
