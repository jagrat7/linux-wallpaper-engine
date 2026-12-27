import { ColorControl } from '@/components/settings/controls/color-control'
import { hexToPropertyColor, propertyColorToHex } from '@/lib/utils'
import { InspectorRow } from './inspector-row'

interface ColorRowProps {
  label: string
  /** As the project stores colors: three numbers from 0 to 1. */
  value: string
  onChange: (value: string) => void
}

/** A color setting in the editor's side panel. */
export function ColorRow({ label, value, onChange }: ColorRowProps) {
  return (
    <InspectorRow label={label}>
      {(labelId) => (
        <ColorControl
          value={propertyColorToHex(value)}
          labelledBy={labelId}
          onChange={(hex) => onChange(hexToPropertyColor(hex))}
        />
      )}
    </InspectorRow>
  )
}
