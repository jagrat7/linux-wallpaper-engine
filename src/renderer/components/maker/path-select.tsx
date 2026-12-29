import type { MakerPath } from '@wallpaperx/contracts/maker'
import { SelectControl } from '@/components/settings/controls/select-control'
import { InspectorRow } from './inspector-row'
import { PATH_FIELD } from './path-context'

export function PathSelect({
  label,
  paths,
  source,
  onChange,
}: {
  label: string
  paths: MakerPath[]
  source?: number
  onChange: (source?: number) => void
}) {
  return (
    <InspectorRow label={label}>
      {(id) => (
        <SelectControl
          labelledBy={id}
          triggerClassName={PATH_FIELD}
          value={String(source ?? 'off')}
          options={[
            { label: 'None', value: 'off' },
            ...paths.map(({ id, name }) => ({ label: name, value: String(id) })),
          ]}
          onChange={(value) => onChange(value === 'off' ? undefined : Number(value))}
        />
      )}
    </InspectorRow>
  )
}
