import { InspectorRow } from './inspector-row'
import { NumberField } from './number-field'

export function MotionAmount({
  label,
  ...field
}: { label: string } & Omit<Parameters<typeof NumberField>[0], 'label' | 'labelledBy'>) {
  return (
    <InspectorRow label={label}>
      {(labelId) => <NumberField {...field} labelledBy={labelId} className="flex-1" />}
    </InspectorRow>
  )
}
