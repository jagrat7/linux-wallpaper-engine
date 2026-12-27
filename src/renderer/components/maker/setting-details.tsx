import { use, useId } from 'react'
import type { MakerDocument, MakerProject, MakerUserProperty } from '@wallpaperx/contracts/maker'
import { PROPERTY_ALERTS, PROPERTY_DIVIDERS } from '@wallpaperx/contracts/wallpaper'
import { ColorControl } from '@/components/settings/controls/color-control'
import { SelectControl } from '@/components/settings/controls/select-control'
import { SliderControl } from '@/components/settings/controls/slider-control'
import { Textarea } from '@/components/ui/textarea'
import { PropertyControl } from '@/components/wallpaper/details-card/property-settings/custom-prop-variants'
import type { MakerChange } from '@/hooks/use-maker-editor'
import { MediaContext } from '@/hooks/use-media-import'
import { changeUserProperty } from '@/lib/maker'
import { renameSetting, settingKey, settingLabel } from '@/lib/maker-user-settings'
import { cn, hexToPropertyColor, propertyColorToHex } from '@/lib/utils'
import { InspectorRow } from './inspector-row'
import { NameField } from './name-field'
import { NumberField, PANEL_FIELD } from './number-field'
import { SettingChoices } from './setting-choices'
import { SettingCondition } from './setting-condition'
import { SettingImage } from './setting-image'
import { SwitchRow } from './switch-row'

const SELECT = cn(PANEL_FIELD, 'h-7 w-full max-w-none text-xs')

const capitalized = (word: string) => word.charAt(0).toUpperCase() + word.slice(1)
const BOXES = [
  { label: 'None', value: 'none' },
  ...PROPERTY_ALERTS.map((value) => ({ label: capitalized(value), value })),
] as const
const DECIMALS = ['1', '0.1', '0.01', '0.001'].map((step, value) => ({
  label: value === 0 ? 'Whole numbers' : `${value} decimal${value > 1 ? 's' : ''}`,
  value: step,
}))
const FILE_TYPES = [
  { label: 'Pictures', value: 'image' },
  { label: 'Videos', value: 'video' },
] as const

// Those whose starting value is a control of their own. A shortcut has none: only its user sets it
const HAS_START: ReadonlyArray<MakerUserProperty['type']> = ['bool', 'slider', 'color', 'textinput']

/** Everything about one entry in the wallpaper's settings. */
export function SettingDetails({
  project,
  document,
  property,
  bound,
  change,
  onRenamed,
}: {
  project: MakerProject
  document: MakerDocument
  property: MakerUserProperty
  /** Something in the scene follows it, and gives it its starting value. */
  bound: boolean
  change: MakerChange
  onRenamed: (name: string) => void
}) {
  const { name, type, text } = property
  const textId = useId()
  const { canPlayMedia } = use(MediaContext)
  const edit = (next: (current: MakerUserProperty) => MakerUserProperty, field = 'text') =>
    change((current) => changeUserProperty(current, name, next), { group: `${name}:${field}` })
  const set = (patch: Partial<MakerUserProperty>) =>
    edit((current) => ({ ...current, ...patch }), Object.keys(patch).join())
  const divider = PROPERTY_DIVIDERS.find(({ value }) => value === (property.divider ?? 'fade'))
  const takes = divider && 'takes' in divider ? divider.takes : undefined
  const defaultHue = divider && 'hue' in divider ? divider.hue : 0

  return (
    <div>
      {type !== 'image' && type !== 'divider' && type !== 'groupend' && (
        <InspectorRow label={type === 'text' ? 'Text' : 'Name'} stacked={type === 'text'}>
          {(labelId) =>
            property.phrase ? (
              <p className="text-xs" title="Change it under Translations">
                {text}
              </p>
            ) : type === 'text' ? (
              <>
                <Textarea
                  aria-labelledby={labelId}
                  aria-describedby={textId}
                  value={text}
                  className={cn(PANEL_FIELD, 'min-h-14 py-1.5 text-xs')}
                  onChange={(event) => set({ text: event.target.value })}
                />
                <p id={textId} className="text-muted-foreground pt-1 text-xs">
                  **bold**, *italic*, ~~struck~~ and [links](https://example.com)
                </p>
              </>
            ) : (
              <NameField
                text={text}
                label={`Name of ${text}`}
                onRename={(next) => set({ text: next })}
              />
            )
          }
        </InspectorRow>
      )}
      <InspectorRow label="Key">
        {() => (
          <NameField
            text={name}
            label={`Key of ${text || settingLabel(type)}, for scripts and conditions`}
            onRename={(next) =>
              change((current) => {
                const renamed = renameSetting(current, name, next)
                const place = current.properties.findIndex((entry) => entry.name === name)
                onRenamed(renamed.properties[place]?.name ?? settingKey(next))
                return renamed
              })
            }
          />
        )}
      </InspectorRow>

      {type === 'slider' && !bound && (
        <>
          <InspectorRow label="From, to">
            {() => (
              <div className="flex gap-1">
                <NumberField
                  label="Lowest"
                  value={property.min ?? 0}
                  onChange={(min) => set({ min })}
                />
                <NumberField
                  label="Highest"
                  value={property.max ?? 1}
                  onChange={(max) => set({ max })}
                />
              </div>
            )}
          </InspectorRow>
          <InspectorRow label="Steps">
            {(labelId) => (
              <SelectControl
                options={DECIMALS}
                value={String(property.step ?? 0.1)}
                labelledBy={labelId}
                triggerClassName={SELECT}
                onChange={(step) => set({ step: Number(step) })}
              />
            )}
          </InspectorRow>
        </>
      )}
      {type === 'combo' && <SettingChoices property={property} onChange={edit} />}
      {HAS_START.includes(type) &&
        (bound ? (
          <p className="text-muted-foreground px-1 py-1 text-xs">
            Starts as set on its layer, effect or the scene
          </p>
        ) : (
          <InspectorRow label="Starts as">
            {() => (
              <PropertyControl
                property={property}
                value={property.value}
                onChange={(value) => set({ value })}
              />
            )}
          </InspectorRow>
        ))}
      {(type === 'file' || type === 'directory') && (
        <InspectorRow label="Holds">
          {(labelId) => (
            <SelectControl
              options={FILE_TYPES}
              value={property.fileType ?? 'image'}
              labelledBy={labelId}
              triggerClassName={SELECT}
              onChange={(fileType) => set({ fileType })}
            />
          )}
        </InspectorRow>
      )}
      {type === 'directory' && (
        <SwitchRow
          label="All at once"
          checked={property.fetchAll ?? false}
          onChange={(fetchAll) => set({ fetchAll })}
        />
      )}
      {type === 'usershortcut' && (
        <p className="text-muted-foreground px-1 py-1 text-xs">
          A layer opens it from a script on what it shows:{' '}
          <code>
            export function cursorClick() {'{'} engine.openUserShortcut(&apos;{name}&apos;) {'}'}
          </code>
        </p>
      )}
      {(type === 'usershortcut' || type === 'scenetexture') && !canPlayMedia && (
        <p className="text-warning px-1 py-1 text-xs">
          Your linux-wallpaperengine doesn’t have this yet. Update it to use this setting.
        </p>
      )}
      {type === 'text' && (
        <InspectorRow label="Box">
          {(labelId) => (
            <SelectControl
              options={BOXES}
              value={property.alert ?? 'none'}
              labelledBy={labelId}
              triggerClassName={SELECT}
              onChange={(alert) => set({ alert: alert === 'none' ? undefined : alert })}
            />
          )}
        </InspectorRow>
      )}
      {type === 'divider' && (
        <>
          <InspectorRow label="Style">
            {(labelId) => (
              <SelectControl
                options={PROPERTY_DIVIDERS}
                value={divider?.value ?? 'fade'}
                labelledBy={labelId}
                triggerClassName={SELECT}
                onChange={(style) => set({ divider: style, color: undefined, hue: undefined })}
              />
            )}
          </InspectorRow>
          {takes === 'color' && (
            <InspectorRow label="Color">
              {(labelId) => (
                <ColorControl
                  value={propertyColorToHex(property.color ?? '0.93333 0.93333 0.93333')}
                  labelledBy={labelId}
                  onChange={(hex) => set({ color: hexToPropertyColor(hex) })}
                />
              )}
            </InspectorRow>
          )}
          {takes === 'hue' && (
            <InspectorRow label="Hue">
              {() => (
                <SliderControl
                  min={0}
                  max={1}
                  step={0.01}
                  value={property.hue ?? defaultHue}
                  onChange={(hue) => set({ hue })}
                />
              )}
            </InspectorRow>
          )}
        </>
      )}
      {type === 'image' && <SettingImage project={project} property={property} set={set} />}
      {type !== 'groupend' && (
        <SettingCondition
          document={document}
          name={name}
          condition={property.condition}
          onChange={(condition) => set({ condition })}
        />
      )}
    </div>
  )
}
