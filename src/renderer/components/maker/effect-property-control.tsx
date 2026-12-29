import type { MakerEffectProperty, MakerValue } from '@wallpaperx/contracts/maker'
import { ColorControl } from '@/components/settings/controls/color-control'
import { SelectControl } from '@/components/settings/controls/select-control'
import { Switch } from '@/components/ui/switch'
import { isAngleProperty, toDegrees, toRadians } from '@/lib/maker'
import { cn, hexToPropertyColor, propertyColorToHex } from '@/lib/utils'
import { NumberField, PANEL_FIELD } from './number-field'
import { TextureControl } from './texture-control'
import { ValueSlider } from './value-slider'

interface EffectPropertyControlProps {
  property: MakerEffectProperty
  value: MakerValue
  onChange: (value: MakerValue) => void
  /** The id of the row label that names the control. */
  labelledBy: string
}

const AXES = 'xyzw'

/**
 * The control an effect property's catalog type asks for, holding its current value. Angles the
 * catalog keeps in radians are shown and typed in degrees.
 */
export function EffectPropertyControl({
  property,
  value,
  onChange,
  labelledBy,
}: EffectPropertyControlProps) {
  if (isAngleProperty(property)) {
    const radians = Number(value)
    const fallback = Number(property.default)
    return (
      <ValueSlider
        min={0}
        max={property.control === 'slider' ? toDegrees(property.max) : 360}
        step={1}
        value={toDegrees(radians)}
        suffix="°"
        labelledBy={labelledBy}
        // A turn back to the default keeps the catalog's exact value, so the row reads unchanged
        onChange={(degrees) =>
          onChange(degrees === toDegrees(fallback) ? fallback : toRadians(degrees))
        }
      />
    )
  }

  switch (property.control) {
    case 'slider':
      return (
        <ValueSlider
          min={property.min}
          max={property.max}
          step={property.step}
          value={Number(value)}
          onChange={onChange}
          labelledBy={labelledBy}
        />
      )
    case 'number':
      return (
        <NumberField
          value={Number(value)}
          onChange={onChange}
          labelledBy={labelledBy}
          className="ml-auto w-20"
        />
      )
    case 'bool':
      return (
        <Switch
          checked={value === true || value === 1 || value === '1'}
          onCheckedChange={onChange}
          aria-labelledby={labelledBy}
          className="ml-auto"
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
          labelledBy={labelledBy}
          triggerClassName={cn(PANEL_FIELD, 'ml-auto h-7 w-full max-w-none text-xs')}
        />
      )
    case 'color':
      return (
        <div className="ml-auto">
          <ColorControl
            value={propertyColorToHex(String(value))}
            onChange={(hex) => onChange(hexToPropertyColor(hex))}
            labelledBy={labelledBy}
          />
        </div>
      )
    case 'vector': {
      const components = String(value).split(/\s+/).map(Number)
      return (
        <div
          role="group"
          aria-labelledby={labelledBy}
          className={cn('grid gap-1', property.size > 3 ? 'grid-cols-2' : 'grid-flow-col')}
        >
          {Array.from({ length: property.size }, (_unused, index) => (
            <NumberField
              key={index}
              value={components[index] ?? 0}
              label={`${property.label} ${AXES[index] ?? index + 1}`}
              prefix={AXES[index]}
              className="w-auto"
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
    case 'texture':
      return (
        <TextureControl
          value={String(value)}
          onChange={onChange}
          labelledBy={labelledBy}
          paint={property.paint && { key: property.key, kind: property.paint }}
          normal={property.normal}
        />
      )
    default:
      return null
  }
}
