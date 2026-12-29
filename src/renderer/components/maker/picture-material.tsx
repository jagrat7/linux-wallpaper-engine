import { Fragment, use, useState } from 'react'
import {
  MAKER_PICTURE_BLENDING,
  MAKER_PICTURE_MATERIAL,
  isMakerPropertyActive,
  makerEffectValue,
} from '@wallpaperx/contracts/maker'
import { SelectControl } from '@/components/settings/controls/select-control'
import type { MakerChange } from '@/hooks/use-maker-editor'
import { TextureContext } from '@/hooks/use-mask-painting'
import { setMaterialBlending, setMaterialValue, type PictureLayer } from '@/lib/maker'
import { cn } from '@/lib/utils'
import { BrushSettings } from './brush-settings'
import { EffectPropertyControl } from './effect-property-control'
import { FoldArrow } from './fold-arrow'
import { InspectorRow } from './inspector-row'
import { PANEL_FIELD } from './number-field'
import { RendererContext } from './renderer-context'

// What every renderer draws
const BASIC = ['translucent', 'normal', 'additive']

/**
 * A picture's own material: whether light layers light it and it mirrors what is below, the maps
 * that shape both, and how it goes over the layers below.
 */
export function PictureMaterial({ layer, change }: { layer: PictureLayer; change: MakerChange }) {
  const [open, setOpen] = useState(layer.material !== undefined)
  const { painting } = use(TextureContext)
  const { canBlendMaterials } = use(RendererContext)
  const settings = { values: layer.material?.values ?? {} }
  const blending = layer.material?.blending ?? 'translucent'
  const properties = MAKER_PICTURE_MATERIAL.filter((property) =>
    isMakerPropertyActive(settings, { properties: MAKER_PICTURE_MATERIAL }, property),
  )
  const reflects = settings.values.REFLECTION === true
  return (
    <>
      <button
        type="button"
        aria-expanded={open}
        className="text-muted-foreground hover:text-foreground flex h-7 w-full items-center gap-1 px-1 text-xs font-medium"
        onClick={() => setOpen(!open)}
      >
        <FoldArrow folded={!open} />
        Material
      </button>
      {open && (
        <div role="group" aria-label="Material">
          <InspectorRow
            label="Blending"
            onReset={
              blending === 'translucent'
                ? undefined
                : () => change((current) => setMaterialBlending(current, layer.id, undefined))
            }
          >
            {(labelId) => (
              <SelectControl
                options={MAKER_PICTURE_BLENDING.filter(
                  ({ value }) => canBlendMaterials || BASIC.includes(value) || value === blending,
                )}
                value={blending}
                labelledBy={labelId}
                onChange={(next) => {
                  const mode = MAKER_PICTURE_BLENDING.find(({ value }) => value === next)
                  change((current) => setMaterialBlending(current, layer.id, mode?.value))
                }}
                triggerClassName={cn(PANEL_FIELD, 'h-7 w-full max-w-none text-xs')}
              />
            )}
          </InspectorRow>
          {properties.map((property) => (
            <Fragment key={property.key}>
              <InspectorRow
                label={property.label}
                onReset={
                  Object.hasOwn(settings.values, property.key)
                    ? () =>
                        change((current) =>
                          setMaterialValue(current, layer.id, property, property.default),
                        )
                    : undefined
                }
              >
                {(labelId) => (
                  <EffectPropertyControl
                    property={property}
                    value={makerEffectValue(settings, property)}
                    labelledBy={labelId}
                    onChange={(value) =>
                      change((current) => setMaterialValue(current, layer.id, property, value), {
                        group: `${layer.id}:material:${property.key}`,
                      })
                    }
                  />
                )}
              </InspectorRow>
              {painting?.key === property.key && <BrushSettings paint={painting.paint} />}
            </Fragment>
          ))}
          {reflects && !settings.values.texture_1 && (
            <p className="text-muted-foreground px-1 text-xs">
              Reflections follow a normal map, so pick one to see them
            </p>
          )}
        </div>
      )}
    </>
  )
}
