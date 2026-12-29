import type { MakerLayer } from '@wallpaperx/contracts/maker'
import {
  MAKER_DEFAULT_PLACE,
  type MakerPlace,
  type MakerVector,
} from '@wallpaperx/contracts/maker-space'
import type { MakerChange } from '@/hooks/use-maker-editor'
import { keyed } from '@/lib/maker'
import { placeLayer } from '@/lib/maker-space'
import { InspectorRow } from './inspector-row'
import { NumberField } from './number-field'

const ROWS = [
  { part: 'origin', field: 'origin', label: 'Position', step: 0.1 },
  { part: 'rotation', field: 'angles', label: 'Rotation', step: 1 },
  { part: 'scale', field: 'scale', label: 'Scale', step: 0.1 },
] as const

interface PlaceSettingsProps {
  layer: MakerLayer
  change: MakerChange
}

/** Where a layer of a 3D scene is, in scene units and degrees, Y up. */
export function PlaceSettings({ layer, change }: PlaceSettingsProps) {
  const place = layer.place ?? MAKER_DEFAULT_PLACE
  const set = (part: keyof MakerPlace, value: MakerVector) =>
    change((current) => placeLayer(current, layer.id, { ...place, [part]: value }, null), {
      group: `place:${layer.id}:${part}`,
    })
  // A light and a camera have no size, a bulb shines every way, and a sound is only somewhere
  const rows = ROWS.filter(({ part }) =>
    layer.kind === 'sound'
      ? part === 'origin'
      : layer.kind === 'light'
        ? part === 'origin' || (part === 'rotation' && layer.shape !== 'point')
        : layer.kind !== 'camera' || part !== 'scale',
  )
  return (
    <>
      {rows.map(({ part, field, label, step }) => {
        const values = place[part]
        const initial = MAKER_DEFAULT_PLACE[part]
        return (
          <InspectorRow
            key={part}
            label={label}
            animated={'tracks' in layer && keyed(layer, field)}
            onReset={
              values.every((value, axis) => value === initial[axis])
                ? undefined
                : () => set(part, [...initial])
            }
          >
            {(labelId) => (
              <div role="group" aria-labelledby={labelId} className="flex flex-1 gap-1">
                {(['X', 'Y', 'Z'] as const).map((axis, index) => (
                  <NumberField
                    key={axis}
                    label={`${label} ${axis}`}
                    prefix={axis}
                    value={Math.round(values[index] * 1000) / 1000}
                    step={step}
                    className="min-w-0 flex-1"
                    onChange={(value) => {
                      const next: MakerVector = [...values]
                      next[index] = value
                      set(part, next)
                    }}
                  />
                ))}
              </div>
            )}
          </InspectorRow>
        )
      })}
    </>
  )
}
