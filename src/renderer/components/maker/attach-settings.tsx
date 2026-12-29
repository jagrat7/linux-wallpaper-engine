import { useAtomValue } from '@effect/atom-react'
import type { MakerDocument, MakerLayer } from '@wallpaperx/contracts/maker'
import { SelectControl } from '@/components/settings/controls/select-control'
import type { MakerChange } from '@/hooks/use-maker-editor'
import { changeLayer, layerGroup, pictureToCanvas } from '@/lib/maker'
import { dataOf, rpcQuery } from '@/lib/rpc'
import { cn } from '@/lib/utils'
import { InspectorRow } from './inspector-row'
import { PANEL_FIELD } from './number-field'

interface AttachSettingsProps {
  document: MakerDocument
  layer: MakerLayer
  change: MakerChange
}

const NONE = 'none'

/** Hangs a layer on a point of a puppet's bones, so it moves along. Hidden without such a point. */
export function AttachSettings({ document, layer, change }: AttachSettingsProps) {
  // An older renderer would leave it at the puppet's middle
  const canRig = useAtomValue(rpcQuery('maker.snapshot'), dataOf)?.canRigPuppets
  const attach = 'attach' in layer ? layer.attach : undefined
  const points = document.layers.flatMap((puppet) =>
    puppet.kind === 'image' && puppet.id !== layer.id
      ? (puppet.puppet?.points ?? []).map((point) => ({
          puppet,
          point,
          value: `${puppet.id}:${point.name}`,
        }))
      : [],
  )
  // A 3D scene has no canvas to move on
  if (document.space || points.length === 0 || layerGroup(layer) !== undefined) return null
  if (!canRig && !attach) return null
  if (!['image', 'solid', 'text', 'particle'].includes(layer.kind)) return null

  return (
    <InspectorRow label="Moves with">
      {(labelId) => (
        <SelectControl
          options={[
            { value: NONE, label: 'Nothing' },
            ...points.map(({ value, puppet, point }) => ({
              value,
              label: `${puppet.name}: ${point.name}`,
            })),
          ]}
          value={attach ? `${attach.layer}:${attach.point}` : NONE}
          labelledBy={labelId}
          triggerClassName={cn(PANEL_FIELD, 'h-7 w-full max-w-none text-xs')}
          onChange={(next) => {
            const target = points.find(({ value }) => value === next)
            change((current) =>
              changeLayer(current, layer.id, (one) => {
                if (!('origin' in one) || one.kind === 'path' || one.kind === 'group') return one
                if (one.kind === 'sound' || one.kind === 'light' || one.kind === 'model') return one
                if (!target) return { ...one, attach: undefined }
                // It jumps to the point, and can be dragged from there
                const [x, y] = pictureToCanvas(current, target.puppet, target.point.place)
                return {
                  ...one,
                  attach: { layer: target.puppet.id, point: target.point.name },
                  origin: [Math.round(x), Math.round(y)],
                }
              }),
            )
          }}
        />
      )}
    </InspectorRow>
  )
}
