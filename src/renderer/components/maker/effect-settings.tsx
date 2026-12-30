import { Fragment, use } from 'react'
import {
  findMakerEffect,
  isMakerPropertyActive,
  type MakerDocument,
  type MakerEffectInstance,
} from '@wallpaperx/contracts/maker'
import type { MakerChange } from '@/hooks/use-maker-editor'
import {
  effectName,
  effectNote,
  isBindable,
  makerPropertyLabel,
  setEffectValue,
  toggleBinding,
} from '@/lib/maker'
import { setTextureSource } from '@/lib/maker-media'
import { TextureContext } from '@/hooks/use-mask-painting'
import { OwnEffectsContext } from './own-effects'
import { BrushSettings } from './brush-settings'
import { PropertyRow } from './property-row'
import { Limits } from './limits'
import { TextureSourceMenu } from './texture-source-menu'

interface EffectSettingsProps {
  document: MakerDocument
  layerId: number
  instance: MakerEffectInstance
  change: MakerChange
}

/** The picked effect's settings: a control per property it uses. */
export function EffectSettings({ document, layerId, instance, change }: EffectSettingsProps) {
  const { effects } = use(OwnEffectsContext)
  const definition = findMakerEffect(instance.effect, effects)
  const name = effectName(instance, effects)
  const properties =
    definition?.properties
      .filter((property) => isMakerPropertyActive(instance, definition, property))
      .map((property) => ({ ...property, label: makerPropertyLabel(definition, property) })) ?? []

  const { canPaint, painting } = use(TextureContext)

  // Rows keep a slot for the toggle when any row in the card has one, so controls line up
  const exposable = properties.some(
    (property) => isBindable(property) || property.control === 'texture',
  )
  const note = effectNote(instance.effect, canPaint, instance)

  return (
    <div role="group" aria-label={`${name} settings`} className="py-1.5">
      <Limits limits={instance.limits} />
      {note && <p className="text-muted-foreground px-1 pb-1 text-xs">{note}</p>}
      {properties.map((property) => (
        <Fragment key={property.key}>
          <PropertyRow
            property={property}
            settings={instance}
            padTrailing={exposable}
            trailing={
              property.control === 'texture' && (
                <TextureSourceMenu
                  document={document}
                  binding={instance.bindings?.[property.key]}
                  label={property.label}
                  onChange={(source) =>
                    change((current) =>
                      setTextureSource(
                        current,
                        { layerId, effect: { id: instance.id, key: property.key } },
                        source,
                      ),
                    )
                  }
                />
              )
            }
            change={change}
            set={(current, value) => setEffectValue(current, layerId, instance, property, value)}
            expose={(current) => toggleBinding(current, layerId, instance, property)}
            group={`${instance.id}:${property.key}`}
          />
          {painting?.key === property.key && <BrushSettings paint={painting.paint} />}
        </Fragment>
      ))}
      {properties.length === 0 && !note && !instance.limits && (
        <p className="text-muted-foreground px-1 text-xs">This effect has no settings</p>
      )}
    </div>
  )
}
