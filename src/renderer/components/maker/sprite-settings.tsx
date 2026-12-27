import type { MakerLayer } from '@wallpaperx/contracts/maker'
import { MAKER_SPRITE_FACINGS, MAKER_SUN } from '@wallpaperx/contracts/maker-material'
import { ColorControl } from '@/components/settings/controls/color-control'
import { SelectControl } from '@/components/settings/controls/select-control'
import { cn, hexToPropertyColor, propertyColorToHex } from '@/lib/utils'
import { InspectorRow } from './inspector-row'
import { NumberField, PANEL_FIELD } from './number-field'
import { SwitchRow } from './switch-row'
import { TextureControl } from './texture-control'
import { ValueSlider } from './value-slider'

type SpriteLayer = Extract<MakerLayer, { kind: 'sprite' }>

const FACINGS = [
  { value: 'screen', label: 'Always to the viewer' },
  { value: 'upright', label: 'Around its axis only' },
  { value: 'fixed', label: 'Along its axis' },
]

interface SpriteSettingsProps {
  layer: SpriteLayer
  /** Changes some settings; `field` groups quick edits to one into one undo step. */
  update: (field: string, edit: Partial<SpriteLayer>) => void
}

/** The settings of a sprite: its picture, how it turns to the viewer, and what hides it. */
export function SpriteSettings({ layer, update }: SpriteSettingsProps) {
  const occluded = layer.occlusion ?? true
  return (
    <>
      <InspectorRow
        label="Picture"
        onReset={
          layer.texture === MAKER_SUN ? undefined : () => update('texture', { texture: MAKER_SUN })
        }
      >
        {(labelId) => (
          <TextureControl
            value={layer.texture}
            labelledBy={labelId}
            onChange={(texture) => update('texture', { texture: String(texture) })}
          />
        )}
      </InspectorRow>
      <InspectorRow label="Width">
        {(labelId) => (
          <NumberField
            labelledBy={labelId}
            value={layer.size}
            min={0.001}
            step={0.1}
            className="flex-1"
            onChange={(size) => update('size', { size })}
          />
        )}
      </InspectorRow>
      <InspectorRow label="Faces">
        {(labelId) => (
          <SelectControl
            options={FACINGS}
            value={layer.facing}
            labelledBy={labelId}
            onChange={(value) => {
              const facing = MAKER_SPRITE_FACINGS.find((candidate) => candidate === value)
              if (facing) update('facing', { facing })
            }}
            triggerClassName={cn(PANEL_FIELD, 'h-7 w-full max-w-none text-xs')}
          />
        )}
      </InspectorRow>
      {layer.facing !== 'screen' && (
        <InspectorRow label="Axis">
          {(labelId) => (
            <div role="group" aria-labelledby={labelId} className="flex flex-1 gap-1">
              {(['X', 'Y', 'Z'] as const).map((name, index) => (
                <NumberField
                  key={name}
                  label={`Axis ${name}`}
                  prefix={name}
                  value={layer.axis[index]}
                  step={0.1}
                  className="min-w-0 flex-1"
                  onChange={(value) => {
                    const axis: SpriteLayer['axis'] = [...layer.axis]
                    axis[index] = value
                    update('axis', { axis })
                  }}
                />
              ))}
            </div>
          )}
        </InspectorRow>
      )}
      {layer.facing !== 'upright' && (
        <InspectorRow label="Turned by">
          {(labelId) => (
            <ValueSlider
              min={-180}
              max={180}
              step={1}
              suffix="°"
              value={layer.turn}
              labelledBy={labelId}
              onChange={(turn) => update('turn', { turn })}
            />
          )}
        </InspectorRow>
      )}
      <InspectorRow label="Tint">
        {(labelId) => (
          <ColorControl
            value={propertyColorToHex(layer.color)}
            labelledBy={labelId}
            onChange={(hex) => update('color', { color: hexToPropertyColor(hex) })}
          />
        )}
      </InspectorRow>
      <InspectorRow label="Opacity">
        {(labelId) => (
          <ValueSlider
            min={0}
            max={1}
            step={0.01}
            floor={0}
            ceiling={1}
            value={layer.alpha}
            labelledBy={labelId}
            onChange={(alpha) => update('alpha', { alpha })}
          />
        )}
      </InspectorRow>
      <SwitchRow label="Glows" checked={layer.glow} onChange={(glow) => update('glow', { glow })} />
      <SwitchRow
        label="Infinitely far"
        checked={layer.far ?? false}
        onChange={(on) => update('far', { far: on || undefined })}
      />
      {layer.facing === 'screen' && (
        <SwitchRow
          label="Points to the middle"
          checked={layer.towardsCenter ?? false}
          onChange={(on) => update('towardsCenter', { towardsCenter: on || undefined })}
        />
      )}
      <SwitchRow
        label="Fades when covered"
        checked={occluded}
        onChange={(on) => update('occlusion', { occlusion: on ? undefined : false })}
      />
      {occluded && (
        <InspectorRow label="Area checked">
          {(labelId) => (
            <ValueSlider
              min={0.05}
              max={3}
              step={0.05}
              floor={0.01}
              suffix="×"
              value={layer.occlusionScale ?? 1}
              labelledBy={labelId}
              onChange={(occlusionScale) => update('occlusionScale', { occlusionScale })}
            />
          )}
        </InspectorRow>
      )}
    </>
  )
}
