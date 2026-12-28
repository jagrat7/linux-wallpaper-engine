import { Circle, CircleDot, X } from 'lucide-react'
import type { MakerDocument } from '@wallpaperx/contracts/maker'
import { IconButton } from '@/components/ui/icon-button'
import type { MakerChange } from '@/hooks/use-maker-editor'
import { changeUserProperty, removeUserProperty } from '@/lib/maker'
import { NameField } from './name-field'

/**
 * The settings the finished wallpaper offers, picked from effect rows: rename how each one reads
 * in the wallpaper's settings, or take it out, and name a dropdown's choices and pick the one it
 * starts on.
 */
export function UserProperties({
  document,
  change,
}: {
  document: MakerDocument
  change: MakerChange
}) {
  const { properties } = document
  if (properties.length === 0)
    return (
      <p className="text-muted-foreground p-4 text-xs">
        Expose a layer, scene or effect setting to let people adjust it after applying the
        wallpaper.
      </p>
    )
  return (
    <ul className="grid grid-cols-[repeat(auto-fit,minmax(15rem,1fr))] items-start gap-2 p-2">
      {properties.map((property) => (
        <li key={property.name}>
          <p className="text-muted-foreground px-1 pb-1 text-xs">
            {property.name} · {property.type}
          </p>
          <div className="flex items-center gap-1">
            <NameField
              text={property.text}
              label={`Name of ${property.text}`}
              onRename={(text) =>
                change((current) =>
                  changeUserProperty(current, property.name, (edit) => ({ ...edit, text })),
                )
              }
            />
            <IconButton
              icon={X}
              size="sm"
              aria-label={`Remove ${property.text} from the wallpaper's settings`}
              title="Remove"
              onClick={() =>
                change((current) => removeUserProperty(current, property.name), {
                  removed: property.text,
                })
              }
            />
          </div>
          {property.options && (
            <div
              role="radiogroup"
              aria-label={`${property.text} choices`}
              // Indented under the dropdown, and ending where its name does
              className="space-y-1 py-1 pr-8 pl-2"
            >
              {property.options.map((option) => (
                <div key={option.value} className="flex items-center gap-1">
                  <IconButton
                    icon={option.value === property.value ? CircleDot : Circle}
                    size="sm"
                    role="radio"
                    aria-checked={option.value === property.value}
                    aria-label={`Pick ${option.label} at first`}
                    title="Picked at first"
                    className="[&>svg]:size-3.5"
                    onClick={() =>
                      change((current) =>
                        changeUserProperty(current, property.name, (edit) => ({
                          ...edit,
                          value: option.value,
                        })),
                      )
                    }
                  />
                  <NameField
                    text={option.label}
                    label={`Name of the ${option.label} choice`}
                    onRename={(label) =>
                      change((current) =>
                        changeUserProperty(current, property.name, (edit) => ({
                          ...edit,
                          options: edit.options?.map((entry) =>
                            entry.value === option.value ? { ...entry, label } : entry,
                          ),
                        })),
                      )
                    }
                  />
                </div>
              ))}
            </div>
          )}
        </li>
      ))}
    </ul>
  )
}
