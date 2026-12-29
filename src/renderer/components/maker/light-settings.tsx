import { useState } from 'react'
import {
  MAKER_LIGHT_DEFAULTS,
  MAKER_LIGHT_SHAPES,
  type MakerLayer,
} from '@wallpaperx/contracts/maker'
import {
  MAKER_CASCADES,
  MAKER_COOKIES,
  MAKER_FALLOFF,
  MAKER_LIGHT_CAN,
  MAKER_VOLUMETRICS,
} from '@wallpaperx/contracts/maker-light'
import { ColorControl } from '@/components/settings/controls/color-control'
import { SelectControl } from '@/components/settings/controls/select-control'
import { cn, hexToPropertyColor, propertyColorToHex } from '@/lib/utils'
import { useCanDrawSpace } from '@/hooks/use-can-draw-space'
import { InspectorRow } from './inspector-row'
import { PANEL_FIELD } from './number-field'
import { SwitchRow } from './switch-row'
import { TextureControl } from './texture-control'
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

const NO_COOKIE = 'none'
const OWN_COOKIE = 'own'
const COOKIE_OPTIONS = [
  { value: NO_COOKIE, label: 'Nothing' },
  ...MAKER_COOKIES.map((name, index) => ({
    value: name,
    label: `Flashlight ${index + 1}`,
  })),
  { value: OWN_COOKIE, label: 'A picture' },
]

const can = (feature: keyof typeof MAKER_LIGHT_CAN, shape: Shape) =>
  (MAKER_LIGHT_CAN[feature] as readonly Shape[]).includes(shape)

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
      max: 25,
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
      label: 'Falloff',
      value: layer.falloff ?? MAKER_FALLOFF,
      min: 0.1,
      max: 4,
      step: 0.1,
      shapes: ['point', 'spot', 'tube'],
      edit: (falloff) => ({ falloff }),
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

  const cascades = layer.cascades ?? MAKER_CASCADES
  const farthest = space ? 400 : 4000
  const canDrawSpace = useCanDrawSpace()
  // The renderer shades and fills the air of 3D scenes only
  const inSpace = canDrawSpace && space
  // A picture has its own edge, so only the outer cone counts then
  const hidden = layer.cookie !== undefined && layer.shape === 'spot' ? 'Inner cone' : undefined
  const cookie = layer.cookie
  const ownCookie = cookie !== undefined && !COOKIE_OPTIONS.some(({ value }) => value === cookie)
  const [choosing, setChoosing] = useState(false)
  const air = layer.volumetrics
  const setAir = (field: string, edit: Partial<typeof MAKER_VOLUMETRICS>) =>
    update(`air-${field}`, { volumetrics: { ...(air ?? MAKER_VOLUMETRICS), ...edit } })
  const slider = (
    label: string,
    value: number,
    [min, max, step]: readonly [number, number, number],
    onChange: (value: number) => void,
  ) => (
    <InspectorRow key={label} label={label}>
      {(labelId) => (
        <ValueSlider
          value={value}
          min={min}
          max={max}
          floor={min}
          step={step}
          labelledBy={labelId}
          onChange={onChange}
        />
      )}
    </InspectorRow>
  )

  return (
    <>
      <p className="text-muted-foreground px-1 pb-1 text-xs">
        Lights 3D models, and pictures with Lighting turned on
      </p>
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
            shapes.includes(layer.shape) &&
            label !== hidden &&
            !(locked && ['Direction', 'Tilt'].includes(label)),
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
      {!canDrawSpace && (
        <p className="text-muted-foreground px-1 py-1 text-xs">
          {space ? 'Shadows, beams and projected pictures need' : 'Projected pictures need'} a newer
          Lovely
        </p>
      )}
      {canDrawSpace && can('cookie', layer.shape) && (
        <InspectorRow label="Projects">
          {(labelId) => (
            <SelectControl
              options={COOKIE_OPTIONS}
              value={ownCookie || choosing ? OWN_COOKIE : (cookie ?? NO_COOKIE)}
              labelledBy={labelId}
              onChange={(value) => {
                setChoosing(value === OWN_COOKIE)
                if (value !== OWN_COOKIE)
                  update('cookie', { cookie: value === NO_COOKIE ? undefined : value })
              }}
              triggerClassName={cn(PANEL_FIELD, 'h-7 w-full max-w-none text-xs')}
            />
          )}
        </InspectorRow>
      )}
      {canDrawSpace && can('cookie', layer.shape) && (ownCookie || choosing) && (
        <InspectorRow label="Picture">
          {(labelId) => (
            <TextureControl
              value={ownCookie ? cookie : ''}
              labelledBy={labelId}
              onChange={(texture) => update('cookie', { cookie: String(texture) })}
            />
          )}
        </InspectorRow>
      )}
      {inSpace && can('shadow', layer.shape) && (
        <SwitchRow
          label="Cast shadows"
          checked={layer.castShadow ?? false}
          onChange={(on) => update('castShadow', { castShadow: on || undefined })}
        />
      )}
      {inSpace &&
        layer.castShadow &&
        layer.shape === 'directional' &&
        ['Sharp shadows to', 'Middling to', 'Coarse to'].map((label, index) =>
          slider(label, cascades[index], [0.5, farthest, 0.5], (value) => {
            // Each reaches at least as far as the one before
            const next = cascades.map((distance, at) =>
              at < index
                ? Math.min(distance, value)
                : at > index
                  ? Math.max(distance, value)
                  : value,
            )
            update(`cascade${index}`, { cascades: [next[0], next[1], next[2]] })
          }),
        )}
      {inSpace &&
        layer.castShadow &&
        layer.shape === 'point' &&
        slider(
          'Source size',
          layer.sourceSize ?? 0,
          space ? [0, 5, 0.01] : [0, 500, 1],
          (sourceSize) => update('sourceSize', { sourceSize }),
        )}
      {inSpace && can('volumetrics', layer.shape) && (
        <SwitchRow
          label="Shows in the air"
          checked={air !== undefined}
          onChange={(on) => update('air', { volumetrics: on ? MAKER_VOLUMETRICS : undefined })}
        />
      )}
      {inSpace && air && can('volumetrics', layer.shape) && (
        <>
          {slider('Thickness', air.thickness, [0, 2, 0.01], (thickness) =>
            setAir('thickness', { thickness }),
          )}
          {slider('Brightness', air.brightness, [0, 10, 0.05], (brightness) =>
            setAir('brightness', { brightness }),
          )}
          {layer.shape === 'directional'
            ? slider('Seen to', air.distance, [1, farthest, 1], (distance) =>
                setAir('distance', { distance }),
              )
            : slider('Air falloff', air.falloff, [0, 4, 0.05], (falloff) =>
                setAir('falloff', { falloff }),
              )}
        </>
      )}
    </>
  )
}
