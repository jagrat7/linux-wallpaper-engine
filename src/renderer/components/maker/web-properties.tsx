import { Plus, X } from 'lucide-react'
import type { MakerDocument, MakerUserProperty } from '@wallpaperx/contracts/maker'
import { SelectControl } from '@/components/settings/controls/select-control'
import { Button } from '@/components/ui/button'
import { IconButton } from '@/components/ui/icon-button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import type { MakerChange } from '@/hooks/use-maker-editor'
import {
  changeUserProperty,
  removeUserProperty,
  renameProperty,
  setPropertyType,
} from '@/lib/maker'
import { ColorRow } from './color-row'
import { InspectorRow } from './inspector-row'
import { NameField } from './name-field'
import { NumberField, PANEL_FIELD } from './number-field'

const TYPES = [
  { value: 'bool', label: 'Switch' },
  { value: 'slider', label: 'Slider' },
  { value: 'color', label: 'Color' },
  { value: 'combo', label: 'Dropdown' },
  { value: 'textinput', label: 'Text box' },
] as const satisfies { value: MakerUserProperty['type']; label: string }[]
const FIELD = `${PANEL_FIELD} h-7 text-xs`

/**
 * The settings a web page offers in the wallpaper's settings. The page gets each by its key,
 * through Wallpaper Engine's `wallpaperPropertyListener.applyUserProperties`.
 */
export function WebProperties({
  document,
  change,
}: {
  document: MakerDocument
  change: MakerChange
}) {
  return (
    <div className="space-y-3">
      {document.properties.length === 0 && (
        <p className="text-muted-foreground text-xs">
          Add settings people can change, which the page reads by their key.
        </p>
      )}
      <ul className="space-y-3">
        {document.properties.map((property, index) => {
          const { name, text, type, value, options = [], min = 0, max = 100, step = 1 } = property
          const update = (patch: Partial<MakerUserProperty>) =>
            change(
              (current) => changeUserProperty(current, name, (edit) => ({ ...edit, ...patch })),
              { group: `${name}:${Object.keys(patch).join()}` },
            )
          return (
            // The key can be renamed while its field has focus, so it can't name the row
            <li key={index} className="bg-muted/30 rounded-md border p-2" aria-label={text}>
              <div className="flex items-center gap-1 pb-1">
                <NameField
                  text={text}
                  label={`Name of ${text}`}
                  onRename={(next) => update({ text: next })}
                />
                <IconButton
                  icon={X}
                  size="sm"
                  aria-label={`Remove ${text}`}
                  title="Remove"
                  onClick={() =>
                    change((current) => removeUserProperty(current, name), { removed: text })
                  }
                />
              </div>
              <InspectorRow label="Key">
                {() => (
                  <NameField
                    text={name}
                    label={`Key of ${text}`}
                    onRename={(next) => change((current) => renameProperty(current, name, next))}
                  />
                )}
              </InspectorRow>
              <InspectorRow label="Type">
                {(labelId) => (
                  <SelectControl
                    options={TYPES}
                    value={type}
                    labelledBy={labelId}
                    onChange={(next) => {
                      const picked = TYPES.find(({ value: offered }) => offered === next)?.value
                      if (picked) change((current) => setPropertyType(current, picked, name))
                    }}
                    triggerClassName={`${FIELD} w-full max-w-none`}
                  />
                )}
              </InspectorRow>
              {type === 'color' ? (
                <ColorRow
                  label="Starts as"
                  value={value}
                  onChange={(next) => update({ value: next })}
                />
              ) : (
                <InspectorRow label="Starts as">
                  {(labelId) =>
                    type === 'bool' ? (
                      <Switch
                        checked={value === '1'}
                        aria-labelledby={labelId}
                        className="ml-auto"
                        onCheckedChange={(on) => update({ value: on ? '1' : '0' })}
                      />
                    ) : type === 'slider' ? (
                      <NumberField
                        value={Number(value)}
                        labelledBy={labelId}
                        min={min}
                        max={max}
                        step={step}
                        className="w-full"
                        onChange={(next) => update({ value: String(next) })}
                      />
                    ) : type === 'combo' ? (
                      <SelectControl
                        options={options}
                        value={value}
                        labelledBy={labelId}
                        onChange={(next) => update({ value: next })}
                        triggerClassName={`${FIELD} w-full max-w-none`}
                      />
                    ) : (
                      <Input
                        value={value}
                        aria-labelledby={labelId}
                        className={FIELD}
                        onChange={(event) => update({ value: event.target.value })}
                      />
                    )
                  }
                </InspectorRow>
              )}
              {type === 'slider' && (
                <InspectorRow label="Range">
                  {() => (
                    <div className="grid w-full grid-cols-3 gap-1">
                      <NumberField
                        label="Lowest"
                        prefix="↓"
                        className="w-full"
                        value={min}
                        max={max}
                        onChange={(next) =>
                          update({ min: next, value: String(Math.max(next, Number(value))) })
                        }
                      />
                      <NumberField
                        label="Highest"
                        prefix="↑"
                        className="w-full"
                        value={max}
                        min={min}
                        onChange={(next) =>
                          update({ max: next, value: String(Math.min(next, Number(value))) })
                        }
                      />
                      <NumberField
                        label="Step"
                        prefix="±"
                        className="w-full"
                        value={step}
                        min={0.001}
                        onChange={(next) => update({ step: next })}
                      />
                    </div>
                  )}
                </InspectorRow>
              )}
              {type === 'combo' && (
                <InspectorRow label="Choices" stacked>
                  {() => (
                    <div className="space-y-1">
                      {options.map((option, at) => (
                        <div key={option.value} className="flex items-center gap-1">
                          <NameField
                            text={option.label}
                            label={`Choice ${at + 1}`}
                            onRename={(label) =>
                              update({
                                options: options.map((entry) =>
                                  entry === option ? { ...entry, label } : entry,
                                ),
                              })
                            }
                          />
                          <NameField
                            text={option.value}
                            label={`Value of ${option.label}`}
                            onRename={(next) => {
                              if (options.some((entry) => entry.value === next)) return
                              update({
                                options: options.map((entry) =>
                                  entry === option ? { ...entry, value: next } : entry,
                                ),
                                ...(value === option.value && { value: next }),
                              })
                            }}
                          />
                          <IconButton
                            icon={X}
                            size="sm"
                            disabled={options.length < 2}
                            aria-label={`Remove ${option.label}`}
                            title="Remove"
                            onClick={() => {
                              const left = options.filter((entry) => entry !== option)
                              update({
                                options: left,
                                ...(value === option.value && { value: left[0].value }),
                              })
                            }}
                          />
                        </div>
                      ))}
                      <Button
                        size="xs"
                        variant="ghost"
                        onClick={() => {
                          let number = options.length + 1
                          while (options.some((entry) => entry.value === `option${number}`))
                            number++
                          update({
                            options: [
                              ...options,
                              { label: `Option ${number}`, value: `option${number}` },
                            ],
                          })
                        }}
                      >
                        <Plus />
                        Add choice
                      </Button>
                    </div>
                  )}
                </InspectorRow>
              )}
            </li>
          )
        })}
      </ul>
      <Button
        size="xs"
        variant="outline"
        onClick={() => change((current) => setPropertyType(current, 'bool'))}
      >
        <Plus />
        Add setting
      </Button>
    </div>
  )
}
