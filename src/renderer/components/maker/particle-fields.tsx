import { Plus, X } from 'lucide-react'
import type {
  ParticleField,
  ParticleValue,
  ParticleValues,
} from '@wallpaperx/contracts/maker-particles'
import { isParticleFieldShown, particleValue } from '@wallpaperx/maker-particles'
import { ColorControl } from '@/components/settings/controls/color-control'
import { SelectControl } from '@/components/settings/controls/select-control'
import { IconButton } from '@/components/ui/icon-button'
import { Switch } from '@/components/ui/switch'
import { toDegrees, toRadians } from '@/lib/maker'
import { setParticleValue } from '@/lib/maker-particles'
import { cn, hexToPropertyColor, propertyColorToHex } from '@/lib/utils'
import { InspectorRow } from './inspector-row'
import { NumberField, PANEL_FIELD } from './number-field'
import { ValueSlider } from './value-slider'

const MOST_COLORS = 10

const scaled = (color: string, by: number) =>
  color
    .trim()
    .split(/\s+/)
    .map((part) => Number(part) * by)
    .join(' ')

const toBytes = (color: string) =>
  scaled(color, 255)
    .split(' ')
    .map((part) => Math.round(Number(part)))
    .join(' ')

function FieldControl({
  field,
  value,
  onChange,
  labelledBy,
}: {
  field: ParticleField
  value: ParticleValue
  onChange: (value: ParticleValue) => void
  labelledBy: string
}) {
  switch (field.control) {
    case 'number': {
      const by = field.percent ? 100 : 1
      const shared = {
        // A range set for a vector is three numbers, and the renderer takes the first of them
        value: (Number.parseFloat(String(value)) || 0) * by,
        onChange: (next: number) => onChange(next / by),
        step: (field.step ?? 1) * by,
        suffix: field.percent ? '%' : undefined,
        labelledBy,
      }
      return field.slider ? (
        <ValueSlider
          {...shared}
          min={(field.min ?? 0) * by}
          max={(field.max ?? 1) * by}
          floor={(field.min ?? 0) * by}
          ceiling={(field.max ?? 1) * by}
        />
      ) : (
        <NumberField {...shared} min={field.min} max={field.max} className="ml-auto w-20" />
      )
    }
    case 'bool':
      return (
        <Switch
          checked={value === true}
          onCheckedChange={onChange}
          aria-labelledby={labelledBy}
          className="ml-auto"
        />
      )
    case 'select':
      return (
        <SelectControl
          options={field.options.map(({ label, value }) => ({ label, value: String(value) }))}
          value={String(Number.isNaN(Number(value)) ? value : Number(value))}
          onChange={(next) =>
            onChange(field.options.find((option) => String(option.value) === next)?.value ?? next)
          }
          labelledBy={labelledBy}
          triggerClassName={cn(PANEL_FIELD, 'ml-auto h-7 w-full max-w-none text-xs')}
        />
      )
    case 'color': {
      const color = String(value)
      return (
        <div className="ml-auto">
          <ColorControl
            value={propertyColorToHex(field.bytes ? scaled(color, 1 / 255) : color)}
            onChange={(hex) => {
              const next = hexToPropertyColor(hex)
              onChange(field.bytes ? toBytes(next) : next)
            }}
            labelledBy={labelledBy}
          />
        </div>
      )
    }
    case 'colors': {
      const colors = Array.isArray(value) ? value : [String(value)]
      return (
        <div role="group" aria-labelledby={labelledBy} className="flex flex-wrap gap-1">
          {colors.map((color, index) => (
            <div key={index} className="flex items-center">
              <ColorControl
                value={propertyColorToHex(color)}
                onChange={(hex) => onChange(colors.with(index, hexToPropertyColor(hex)))}
                labelledBy={labelledBy}
              />
              {colors.length > 1 && (
                <IconButton
                  icon={X}
                  size="sm"
                  aria-label={`Remove color ${index + 1}`}
                  title="Remove"
                  onClick={() => onChange(colors.toSpliced(index, 1))}
                />
              )}
            </div>
          ))}
          {colors.length < MOST_COLORS && (
            <IconButton
              icon={Plus}
              size="sm"
              aria-label="Add color"
              title="Add color"
              onClick={() => onChange([...colors, '1 1 1'])}
            />
          )}
        </div>
      )
    }
    case 'vector': {
      const parts = String(value).trim().split(/\s+/).map(Number)
      // A bare number in a file fills every axis
      const at = (index: number) => (parts.length === 1 ? parts[0] : (parts[index] ?? 0))
      return (
        <div role="group" aria-labelledby={labelledBy} className="flex gap-1">
          {field.axes.map((axis, index) => (
            <NumberField
              key={axis}
              value={field.degrees ? toDegrees(at(index)) : at(index)}
              label={`${field.label} ${axis}`}
              prefix={axis.length === 1 ? axis : undefined}
              suffix={field.degrees ? '°' : undefined}
              className="flex-1"
              onChange={(next) =>
                onChange(
                  field.axes
                    .map((_, slot) =>
                      slot === index ? (field.degrees ? toRadians(next) : next) : at(slot),
                    )
                    .join(' '),
                )
              }
            />
          ))}
        </div>
      )
    }
  }
}

/** The settings a list of fields describes, showing those that matter with the values as they are. */
export function ParticleFields({
  fields,
  values,
  onChange,
}: {
  fields: readonly ParticleField[]
  values: ParticleValues
  onChange: (values: ParticleValues, key: string) => void
}) {
  return fields
    .filter((field) => isParticleFieldShown(values, fields, field))
    .map((field) => {
      const value = particleValue(values, fields, field)
      const id = `${field.key}${field.control === 'bool' && field.bit ? `:${field.bit}` : ''}`
      const set = (next: ParticleValue | undefined) =>
        onChange(setParticleValue(values, fields, field, next), id)
      const named = field.control === 'vector' && field.axes.some((axis) => axis.length > 1)
      return (
        <InspectorRow
          key={`${id}:${field.control}`}
          label={
            named && field.control === 'vector'
              ? `${field.label} (${field.axes.join(', ').toLowerCase()})`
              : field.label
          }
          stacked={field.control === 'vector' || field.control === 'colors'}
          onReset={String(value) === String(field.default) ? undefined : () => set(undefined)}
        >
          {(labelId) => (
            <FieldControl field={field} value={value} onChange={set} labelledBy={labelId} />
          )}
        </InspectorRow>
      )
    })
}
