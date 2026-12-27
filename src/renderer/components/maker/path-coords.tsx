import { type MakerPathPoint } from '@wallpaperx/contracts/maker'
import { InspectorRow } from './inspector-row'
import { NumberField } from './number-field'

type Pair = MakerPathPoint['position']

/** The two numbers of a point or a handle on a path. */
export function Coords({
  label,
  value,
  set,
}: {
  label: string
  value: Pair
  set: (value: Pair) => void
}) {
  return (
    <InspectorRow label={label}>
      {(id) => (
        <div role="group" aria-labelledby={id} className="flex flex-1 gap-1">
          {(['X', 'Y'] as const).map((axis, i) => (
            <NumberField
              key={axis}
              label={label + ' ' + axis}
              value={value[i]}
              step={1}
              prefix={axis}
              className="flex-1"
              onChange={(n) => set(i ? [value[0], n] : [n, value[1]])}
            />
          ))}
        </div>
      )}
    </InspectorRow>
  )
}
