import type { MakerChange } from '@/hooks/use-maker-editor'
import { changeCamera, type CameraLayer } from '@/lib/maker-space'
import { InspectorRow } from './inspector-row'
import { NumberField } from './number-field'

/** How far a 2D scene's camera is off the middle of the canvas. */
export function CameraPosition({ layer, change }: { layer: CameraLayer; change: MakerChange }) {
  const set = (origin: [number, number]) =>
    change((current) => changeCamera(current, layer.id, (camera) => ({ ...camera, origin })), {
      group: `${layer.id}:origin`,
    })
  const [x, y] = layer.origin
  return (
    <div className="px-3 pt-3 pb-3">
      <InspectorRow label="From the middle" onReset={x || y ? () => set([0, 0]) : undefined}>
        {(labelId) => (
          <div role="group" aria-labelledby={labelId} className="flex flex-1 gap-1">
            <NumberField
              label="Right"
              prefix="x"
              value={x}
              step={1}
              className="flex-1"
              onChange={(v) => set([v, y])}
            />
            <NumberField
              label="Up"
              prefix="y"
              value={y}
              step={1}
              className="flex-1"
              onChange={(v) => set([x, v])}
            />
          </div>
        )}
      </InspectorRow>
    </div>
  )
}
