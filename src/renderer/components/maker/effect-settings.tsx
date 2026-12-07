import {
  findMakerEffect,
  isMakerPropertyActive,
  type MakerEffectInstance,
} from '@wallpaperx/contracts/maker'
import type { MakerChange } from '@/hooks/use-maker-editor'
import {
  effectNote,
  isBindable,
  makerPropertyLabel,
  setEffectValue,
  toggleBinding,
} from '@/lib/maker'
import { PropertyRow } from './property-row'

interface EffectSettingsProps {
  layerId: number
  instance: MakerEffectInstance
  change: MakerChange
}

/** The picked effect's settings: a control per property it uses. */
export function EffectSettings({ layerId, instance, change }: EffectSettingsProps) {
  const definition = findMakerEffect(instance.effect)
  const name = definition?.name ?? instance.effect
  const properties =
    definition?.properties
      .filter((property) => isMakerPropertyActive(instance, definition, property))
      .map((property) => ({ ...property, label: makerPropertyLabel(definition, property) })) ?? []

  // Rows keep a slot for the toggle when any row in the card has one, so controls line up
  const exposable = properties.some(isBindable)
  const note = effectNote(instance.effect, Object.keys(instance.values).length > 0)

  return (
    <div role="group" aria-label={`${name} settings`} className="py-1.5">
      {note && <p className="text-muted-foreground px-1 pb-1 text-xs">{note}</p>}
      {properties.map((property) => (
        <PropertyRow
          key={property.key}
          property={property}
          settings={instance}
          padTrailing={exposable}
          change={change}
          set={(document, value) => setEffectValue(document, layerId, instance, property, value)}
          expose={(document) => toggleBinding(document, layerId, instance, property)}
          group={`${instance.id}:${property.key}`}
        />
      ))}
      {properties.length === 0 && !note && (
        <p className="text-muted-foreground px-1 text-xs">This effect has no settings</p>
      )}
    </div>
  )
}
