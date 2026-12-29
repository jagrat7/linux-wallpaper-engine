import { Fragment, use } from 'react'
import {
  findMakerEffect,
  isMakerPropertyActive,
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
import { TextureContext } from '@/hooks/use-mask-painting'
import { OwnEffectsContext } from './own-effects'
import { BrushSettings } from './brush-settings'
import { PropertyRow } from './property-row'
import { Limits } from './limits'

interface EffectSettingsProps {
  layerId: number
  instance: MakerEffectInstance
  change: MakerChange
}

/** The picked effect's settings: a control per property it uses. */
export function EffectSettings({ layerId, instance, change }: EffectSettingsProps) {
  const { effects } = use(OwnEffectsContext)
  const definition = findMakerEffect(instance.effect, effects)
  const name = effectName(instance, effects)
  const properties =
    definition?.properties
      .filter((property) => isMakerPropertyActive(instance, definition, property))
      .map((property) => ({ ...property, label: makerPropertyLabel(definition, property) })) ?? []

  const { painting } = use(TextureContext)

  // Rows keep a slot for the toggle when any row in the card has one, so controls line up
  const exposable = properties.some(isBindable)
  const note = effectNote(instance.effect, instance)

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
            change={change}
            set={(document, value) => setEffectValue(document, layerId, instance, property, value)}
            expose={(document) => toggleBinding(document, layerId, instance, property)}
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
