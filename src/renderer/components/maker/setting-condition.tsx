import type { MakerDocument } from '@wallpaperx/contracts/maker'
import { useState } from 'react'
import { SelectControl } from '@/components/settings/controls/select-control'
import { Input } from '@/components/ui/input'
import { conditionChoices } from '@/lib/maker-user-settings'
import { isCondition } from '@/lib/property-condition'
import { cn } from '@/lib/utils'
import { InspectorRow } from './inspector-row'
import { PANEL_FIELD } from './number-field'

const ALWAYS = 'always'
const CUSTOM = 'custom'

/**
 * When an entry shows: always, while another setting has a value, or while an expression such as
 * `clock.value == true && style.value == "digital"` holds.
 */
export function SettingCondition({
  document,
  name,
  condition = '',
  onChange,
}: {
  document: MakerDocument
  name: string
  condition?: string
  onChange: (condition: string | undefined) => void
}) {
  const choices = conditionChoices(document, name)
  const [custom, setCustom] = useState(false)
  const listed = choices.some(({ value }) => value === condition)
  const editing = custom || (condition !== '' && !listed)
  return (
    <>
      <InspectorRow label="Shown">
        {(labelId) => (
          <SelectControl
            options={[
              { label: 'Always', value: ALWAYS },
              ...choices,
              { label: 'Your own condition', value: CUSTOM },
            ]}
            value={editing ? CUSTOM : condition || ALWAYS}
            labelledBy={labelId}
            onChange={(next) => {
              setCustom(next === CUSTOM)
              if (next !== CUSTOM) onChange(next === ALWAYS ? undefined : next)
            }}
            triggerClassName={cn(PANEL_FIELD, 'h-7 w-full max-w-none text-xs')}
          />
        )}
      </InspectorRow>
      {editing && (
        <InspectorRow label="Condition" stacked>
          {(labelId) => (
            <>
              <Input
                aria-labelledby={labelId}
                spellCheck={false}
                className={cn(PANEL_FIELD, 'h-7 font-mono text-xs')}
                placeholder={'clock.value == true && style.value == "digital"'}
                value={condition}
                onChange={(event) => onChange(event.target.value || undefined)}
              />
              {condition && !isCondition(condition) && (
                <p className="text-warning pt-1 text-xs">
                  This can’t be read, so the setting always shows
                </p>
              )}
            </>
          )}
        </InspectorRow>
      )}
    </>
  )
}
