import {
  PARTICLE_MATERIAL_FIELDS,
  type MakerParticleSheet,
  type MakerParticleSystem,
} from '@wallpaperx/contracts/maker-particles'
import { InspectorRow } from './inspector-row'
import { InspectorSection } from './inspector-section'
import { NumberField } from './number-field'
import { ParticleFields } from './particle-fields'
import type { EditSystem } from './particle-context'
import { ParticleTexturePicker } from './particle-texture-picker'

const WHOLE_PICTURE: MakerParticleSheet = { columns: 1, rows: 1, frames: 1 }

/** The picture particles are drawn with, and how. */
export function ParticleMaterial({
  system,
  edit,
}: {
  system: MakerParticleSystem
  edit: EditSystem
}) {
  const { material } = system
  const change = (changes: Partial<MakerParticleSystem['material']>, group?: string) =>
    edit((current) => ({ ...current, material: { ...current.material, ...changes } }), group)
  const sheet = material.sheet ?? WHOLE_PICTURE
  const cut = (changes: Partial<MakerParticleSheet>) => {
    const next = { ...sheet, ...changes }
    const cells = next.columns * next.rows
    // A new grid is full until its number of frames is lowered
    const frames = 'frames' in changes ? Math.min(cells, next.frames) : cells
    change({ sheet: cells > 1 ? { ...next, frames } : undefined }, 'sheet')
  }
  return (
    <InspectorSection title="Material">
      <InspectorRow label="Picture">
        {(labelId) => (
          <ParticleTexturePicker
            value={material.texture}
            labelledBy={labelId}
            onChange={(texture) => texture && change({ texture, sheet: undefined })}
          />
        )}
      </InspectorRow>
      {/* Wallpaper Engine's own pictures bring their frames */}
      {!material.texture.includes('/') && (
        <InspectorRow label="Sprite sheet (columns, rows, frames)" stacked>
          {(labelId) => (
            <div role="group" aria-labelledby={labelId} className="flex gap-1">
              {(['columns', 'rows', 'frames'] as const).map((field) => (
                <NumberField
                  key={field}
                  value={sheet[field]}
                  label={`Sprite sheet ${field}`}
                  step={1}
                  min={1}
                  max={field === 'frames' ? sheet.columns * sheet.rows : 64}
                  className="flex-1"
                  onChange={(value) => cut({ [field]: Math.round(value) })}
                />
              ))}
            </div>
          )}
        </InspectorRow>
      )}
      <ParticleFields
        fields={PARTICLE_MATERIAL_FIELDS}
        values={material.values}
        onChange={(values, key) => change({ values }, `material:${key}`)}
      />
      {Boolean(material.values.REFRACT || material.values.LIGHTING) && (
        <InspectorRow label="Normal map">
          {(labelId) => (
            <ParticleTexturePicker
              optional
              value={material.normal}
              labelledBy={labelId}
              onChange={(normal) => change({ normal })}
            />
          )}
        </InspectorRow>
      )}
    </InspectorSection>
  )
}
