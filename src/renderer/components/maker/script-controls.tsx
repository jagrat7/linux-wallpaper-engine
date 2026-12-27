import type { MakerValue, ScriptControl } from '@wallpaperx/contracts/maker'
import { ColorControl } from '@/components/settings/controls/color-control'
import { SelectControl } from '@/components/settings/controls/select-control'
import { Switch } from '@/components/ui/switch'
import { Input } from '@/components/ui/input'
import { hexToPropertyColor, propertyColorToHex } from '@/lib/utils'
import { ExposeToggle } from './expose-toggle'
import { InspectorRow } from './inspector-row'
import type { ScriptValues } from './scene-scripts'
import { ValueSlider } from './value-slider'

/** Controls for the values a script declares with createScriptProperties. */
export function ScriptControls({
  controls,
  values,
  change,
  exposed,
  expose,
}: {
  controls: ScriptControl[]
  values: ScriptValues
  change: (values: ScriptValues) => void
  /** Whether the wallpaper's settings show a value, by its name. */
  exposed: (name: string) => boolean
  expose: (control: ScriptControl, on: boolean) => void
}) {
  return (
    <div className="scrollbar-styled grid max-h-32 shrink-0 grid-cols-2 gap-x-5 overflow-y-auto">
      {controls.map((control) => {
        const { name, label } = control
        const changed = Object.hasOwn(values, name)
        const value = changed ? values[name] : control.value
        const set = (next: MakerValue) => change({ ...values, [name]: next })
        // The user's setting needs a value to start from, so it goes back to the script's own
        const shown = exposed(name)
        const resettable = shown ? value !== control.value : changed
        const reset = () => {
          if (shown) return set(control.value)
          const next = { ...values }
          delete next[name]
          change(next)
        }
        return (
          <InspectorRow
            key={name}
            label={label}
            onReset={resettable ? reset : undefined}
            trailing={
              <ExposeToggle
                label={label}
                exposed={shown}
                onToggle={() => expose(control, !shown)}
              />
            }
          >
            {(labelledBy) => {
              switch (control.kind) {
                case 'bool':
                  return (
                    <Switch
                      className="ml-auto"
                      aria-labelledby={labelledBy}
                      checked={value === true}
                      onCheckedChange={set}
                    />
                  )
                case 'slider':
                  return (
                    <ValueSlider
                      min={control.min}
                      max={control.max}
                      step={control.step}
                      floor={control.min}
                      ceiling={control.max}
                      value={Number(value)}
                      onChange={set}
                      labelledBy={labelledBy}
                    />
                  )
                case 'text':
                  return (
                    <Input
                      aria-labelledby={labelledBy}
                      className="h-7"
                      value={String(value)}
                      onChange={(event) => set(event.target.value)}
                    />
                  )
                case 'color':
                  return (
                    <div className="ml-auto">
                      <ColorControl
                        labelledBy={labelledBy}
                        value={propertyColorToHex(String(value))}
                        onChange={(hex) => set(hexToPropertyColor(hex))}
                      />
                    </div>
                  )
                default:
                  return (
                    <SelectControl
                      labelledBy={labelledBy}
                      options={control.options}
                      value={String(value)}
                      onChange={set}
                      triggerClassName="h-7 w-full text-xs"
                    />
                  )
              }
            }}
          </InspectorRow>
        )
      })}
    </div>
  )
}
