import { Circle, CircleDot, SlidersHorizontal, X } from 'lucide-react'
import type { MakerDocument } from '@wallpaperx/contracts/maker'
import { Button } from '@/components/ui/button'
import { IconButton } from '@/components/ui/icon-button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import type { MakerChange } from '@/hooks/use-maker-editor'
import { changeUserProperty, removeUserProperty } from '@/lib/maker'
import { NameField } from './name-field'

/**
 * The settings the finished wallpaper offers, picked from effect rows: rename how each one reads
 * in the wallpaper's settings, or take it out, and name a dropdown's choices and pick the one it
 * starts on. Shown only once there is one.
 */
export function WallpaperSettingsMenu({
  document,
  change,
}: {
  document: MakerDocument
  change: MakerChange
}) {
  const { properties } = document
  if (properties.length === 0) return null

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          size="sm"
          variant="ghost"
          aria-label={`Wallpaper settings (${properties.length})`}
          title="Settings people can change after applying"
        >
          <SlidersHorizontal className="size-4" />
          Settings
          <span className="bg-muted rounded-full px-1.5 text-[11px] tabular-nums">
            {properties.length}
          </span>
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="w-80 p-0"
        // Focus the panel, not the first name, so a stray key does not rename it
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus()
        }}
      >
        <div className="border-b px-3 py-2">
          <p className="text-sm font-medium">Wallpaper settings</p>
          <p className="text-muted-foreground text-xs">
            Changeable after applying, under these names
          </p>
        </div>
        <ul className="scrollbar-styled max-h-72 space-y-1 overflow-y-auto p-2">
          {properties.map((property) => (
            <li key={property.name}>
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
      </PopoverContent>
    </Popover>
  )
}
