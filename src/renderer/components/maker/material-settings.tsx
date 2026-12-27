import { useState } from 'react'
import {
  isMakerPropertyActive,
  makerEffectValue,
  MAKER_MATERIAL_OPTIONS,
  type MakerLayer,
} from '@wallpaperx/contracts/maker'
import type { MakerMaterial } from '@wallpaperx/contracts/maker-material'
import { SelectControl } from '@/components/settings/controls/select-control'
import { useCanDrawSpace } from '@/hooks/use-can-draw-space'
import { cn } from '@/lib/utils'
import { EffectPropertyControl } from './effect-property-control'
import { InspectorRow } from './inspector-row'
import { InspectorSection } from './inspector-section'
import { PANEL_FIELD } from './number-field'
import { SwitchRow } from './switch-row'

type ModelLayer = Extract<MakerLayer, { kind: 'model' }>

const KEPT = 'kept'
const BLENDINGS = [
  { value: KEPT, label: 'As in its file' },
  { value: 'normal', label: 'Solid' },
  { value: 'translucent', label: 'See-through' },
  { value: 'additive', label: 'Adds its light' },
] as const
const WRAPS = [
  { value: KEPT, label: 'As in its file' },
  { value: 'repeat', label: 'Repeats' },
  { value: 'mirror', label: 'Repeats mirrored' },
  { value: 'clamp', label: 'Stops' },
] as const
const TRIGGER = cn(PANEL_FIELD, 'h-7 w-full max-w-none text-xs')

interface MaterialSettingsProps {
  /** In a 3D scene, which alone has shadows, and depth to fade by. */
  space: boolean
  layer: ModelLayer
  /** Changes a material, for every model that has it. */
  update: (field: string, file: string, edit: Partial<MakerMaterial>) => void
}

/** What a 3D model's surfaces look like: one material at a time. */
export function MaterialSettings({ layer, space, update }: MaterialSettingsProps) {
  const files = Object.keys(layer.materials ?? {})
  const canDrawSpace = useCanDrawSpace()
  const [picked, setPicked] = useState(files[0])
  const file = files.includes(picked) ? picked : files[0]
  const material = layer.materials?.[file]
  if (!material) return null
  const set = (field: string, edit: Partial<MakerMaterial>) =>
    update(`material:${file}:${field}`, file, edit)
  const all = { properties: MAKER_MATERIAL_OPTIONS }
  const { file: own } = material
  const shown = { ...material, values: { ...own?.values, ...material.values } }
  const offered = MAKER_MATERIAL_OPTIONS.filter(
    ({ key }) => (canDrawSpace && space) || !['RECEIVESHADOWS', 'SOFTBLENDING'].includes(key),
  ).filter(({ key }) => canDrawSpace || key !== 'VERTEXCOLOR')
  const choice = <K extends 'blending' | 'wrapU' | 'wrapV'>(
    field: K,
    label: string,
    options: readonly { value: string; label: string }[],
  ) => (
    <InspectorRow key={field} label={label}>
      {(labelId) => (
        <SelectControl
          options={[...options]}
          value={material[field] ?? KEPT}
          labelledBy={labelId}
          onChange={(value) => set(field, { [field]: value === KEPT ? undefined : value })}
          triggerClassName={TRIGGER}
        />
      )}
    </InspectorRow>
  )

  return (
    <InspectorSection title="Material">
      {files.length > 1 && (
        <InspectorRow label="Of">
          {(labelId) => (
            <SelectControl
              options={files.map((value, index) => ({
                value,
                label: `${index + 1}: ${value.replace(/^materials\//, '').replace(/\.json$/, '')}`,
              }))}
              value={file}
              labelledBy={labelId}
              onChange={setPicked}
              triggerClassName={TRIGGER}
            />
          )}
        </InspectorRow>
      )}
      {offered
        .filter((option) => isMakerPropertyActive(shown, all, option))
        .map((option) => {
          const { [option.key]: changed, ...others } = material.values
          return (
            <InspectorRow
              key={option.key}
              label={option.label}
              onReset={
                changed === undefined ? undefined : () => set(option.key, { values: others })
              }
            >
              {(labelId) => (
                <EffectPropertyControl
                  property={option}
                  value={makerEffectValue(shown, option)}
                  labelledBy={labelId}
                  onChange={(value) =>
                    set(option.key, { values: { ...material.values, [option.key]: value } })
                  }
                />
              )}
            </InspectorRow>
          )
        })}
      {choice('blending', 'Blending', BLENDINGS)}
      <SwitchRow
        label="Shows its backs"
        checked={material.bothSides ?? own?.bothSides ?? true}
        onChange={(bothSides) => set('bothSides', { bothSides })}
      />
      <SwitchRow
        label="Hidden by what is nearer"
        checked={material.depthTest ?? own?.depthTest ?? true}
        onChange={(depthTest) => set('depthTest', { depthTest })}
      />
      <SwitchRow
        label="Hides what is behind"
        checked={material.depthWrite ?? own?.depthWrite ?? true}
        onChange={(depthWrite) => set('depthWrite', { depthWrite })}
      />
      {canDrawSpace && choice('wrapU', 'Picture across', WRAPS)}
      {canDrawSpace && choice('wrapV', 'Picture down', WRAPS)}
    </InspectorSection>
  )
}
