import { Switch } from '@/components/ui/switch'
import { InspectorRow } from './inspector-row'

interface SwitchRowProps {
  label: string
  checked: boolean
  onChange: (checked: boolean) => void
}

/** A setting that is on or off, in the editor's side panel. */
export function SwitchRow({ label, checked, onChange }: SwitchRowProps) {
  return (
    <InspectorRow label={label}>
      {(labelId) => (
        <Switch checked={checked} aria-labelledby={labelId} onCheckedChange={onChange} />
      )}
    </InspectorRow>
  )
}
