import {
  MAKER_LIGHT_DEFAULTS,
  MAKER_LIGHT_SHAPES,
  type MakerLayer,
} from '@wallpaperx/contracts/maker'
import { ColorControl } from '@/components/settings/controls/color-control'
import { SelectControl } from '@/components/settings/controls/select-control'
import { cn, hexToPropertyColor, propertyColorToHex } from '@/lib/utils'
import { InspectorRow } from './inspector-row'
import { PANEL_FIELD } from './number-field'
import { ValueSlider } from './value-slider'

type LightLayer = MakerLayer & { kind: 'light' }
type Shape = LightLayer['shape']

const SHAPE_LABELS: Record<Shape, string> = {
  point: 'Point',
  spot: 'Spot',
  directional: 'Directional',
  tube: 'Tube',
}
const SHAPE_OPTIONS = MAKER_LIGHT_SHAPES.map((value) => ({ value, label: SHAPE_LABELS[value] }))

interface LightSettingsProps {
  layer: LightLayer
  /** The canvas's longest side, or as many scene units, which the distances go by. */
  longest: number
  /** In a 3D scene, where it is turned like any other layer. */
  space?: boolean
  /** A locked light keeps pointing where it does. */
  locked: boolean
  /** Changes some settings; `field` groups quick edits to one into one undo step. */
  update: (field: string, edit: Partial<LightLayer>) => void
}

/** The settings of a light layer: its shape, its colour, and what that shape has besides. */
export function LightSettings({
  layer,
  longest,
  space = false,
  locked,
  update,
}: LightSettingsProps) {
  const { direction, tilt, cone, length } = { ...MAKER_LIGHT_DEFAULTS, ...layer }
  const sliders: {
    label: string
    value: number
    min: number
    max: number
    step?: number
    suffix?: string
    shapes: readonly Shape[]
    edit: (value: number) => Partial<LightLayer>
  }[] = [
    {
      label: 'Strength',
      value: layer.intensity,
      min: 0,
      max: 20,
      step: 0.1,
      shapes: MAKER_LIGHT_SHAPES,
      edit: (intensity) => ({ intensity }),
    },
    {
      label: 'Reach',
      value: layer.radius,
      min: space ? 0.1 : 1,
      max: space ? longest : longest * 3,
      step: space ? 0.1 : 1,
      shapes: ['point', 'spot', 'tube'],
      edit: (radius) => ({ radius }),
    },
    {
      label: 'Direction',
      value: direction,
      min: -180,
      max: 180,
      suffix: '°',
      shapes: space ? [] : ['spot', 'directional', 'tube'],
      edit: (value) => ({ direction: value }),
    },
    {
      label: 'Tilt',
      value: tilt,
      min: 0,
      max: 90,
      suffix: '°',
      shapes: space ? [] : ['spot', 'directional'],
      edit: (value) => ({ tilt: value }),
    },
    {
      label: 'Inner cone',
      value: cone[0],
      min: 0,
      max: 89,
      suffix: '°',
      shapes: ['spot'],
      edit: (inner) => ({ cone: [inner, Math.max(inner, cone[1])] }),
    },
    {
      label: 'Outer cone',
      value: cone[1],
      min: 1,
      max: 89,
      suffix: '°',
      shapes: ['spot'],
      edit: (outer) => ({ cone: [Math.min(outer, cone[0]), outer] }),
    },
    {
      label: 'Length',
      value: length,
      min: space ? 0.1 : 1,
      max: longest,
      step: space ? 0.1 : 1,
      shapes: ['tube'],
      edit: (value) => ({ length: value }),
    },
  ]

  return (
    <>
      <p className="text-muted-foreground px-1 pb-1 text-xs">Lights 3D models, not pictures</p>
      <InspectorRow label="Type">
        {(labelId) => (
          <SelectControl
            options={SHAPE_OPTIONS}
            value={layer.shape}
            labelledBy={labelId}
            onChange={(value) => {
              const shape = MAKER_LIGHT_SHAPES.find((candidate) => candidate === value)
              if (shape) update('shape', { shape })
            }}
            triggerClassName={cn(PANEL_FIELD, 'h-7 w-full max-w-none text-xs')}
          />
        )}
      </InspectorRow>
      <InspectorRow label="Color">
        {(labelId) => (
          <ColorControl
            value={propertyColorToHex(layer.color)}
            labelledBy={labelId}
            onChange={(hex) => update('color', { color: hexToPropertyColor(hex) })}
          />
        )}
      </InspectorRow>
      {sliders
        .filter(
          ({ label, shapes }) =>
            shapes.includes(layer.shape) && !(locked && ['Direction', 'Tilt'].includes(label)),
        )
        .map(({ label, value, min, max, step = 1, suffix, edit }) => (
          <InspectorRow key={label} label={label}>
            {(labelId) => (
              <ValueSlider
                value={value}
                min={min}
                max={max}
                floor={min}
                suffix={suffix}
                step={step}
                labelledBy={labelId}
                onChange={(next) => update(label, edit(next))}
              />
            )}
          </InspectorRow>
        ))}
    </>
  )
}
