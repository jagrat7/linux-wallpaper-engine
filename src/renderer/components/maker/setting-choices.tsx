import { Circle, CircleDot, Plus, X } from 'lucide-react'
import type { MakerUserProperty } from '@wallpaperx/contracts/maker'
import { Button } from '@/components/ui/button'
import { IconButton } from '@/components/ui/icon-button'
import { addChoice, removeChoice } from '@/lib/maker-user-settings'
import { NameField } from './name-field'

/** A dropdown's choices: name them, pick the one it starts on, and add or remove them. */
export function SettingChoices({
  property,
  onChange,
}: {
  property: MakerUserProperty
  onChange: (change: (property: MakerUserProperty) => MakerUserProperty) => void
}) {
  const { text, value: picked, options = [], standalone } = property
  return (
    <>
      <div role="radiogroup" aria-label={`${text} choices`} className="space-y-1 py-1">
        {options.map(({ label, value }) => (
          <div key={value} className="flex items-center gap-1">
            <IconButton
              icon={value === picked ? CircleDot : Circle}
              size="sm"
              role="radio"
              aria-checked={value === picked}
              aria-label={`Pick ${label} at first`}
              title="Picked at first"
              className="[&>svg]:size-3.5"
              onClick={() => onChange((edit) => ({ ...edit, value }))}
            />
            <NameField
              text={label}
              label={`Name of the ${label} choice`}
              onRename={(next) =>
                onChange((edit) => ({
                  ...edit,
                  options: edit.options?.map((entry) =>
                    entry.value === value ? { ...entry, label: next } : entry,
                  ),
                }))
              }
            />
            <code
              className="text-muted-foreground shrink-0 px-1 text-xs"
              title="Its value in scripts"
            >
              {value}
            </code>
            {standalone && options.length > 1 && (
              <IconButton
                icon={X}
                size="sm"
                aria-label={`Remove the ${label} choice`}
                title="Remove"
                onClick={() => onChange((edit) => removeChoice(edit, value))}
              />
            )}
          </div>
        ))}
      </div>
      {standalone && (
        <Button size="xs" variant="ghost" onClick={() => onChange(addChoice)}>
          <Plus /> Add choice
        </Button>
      )}
    </>
  )
}
