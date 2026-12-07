import { Eye, EyeOff, Trash2 } from 'lucide-react'
import {
  findMakerEffect,
  isMakerPropertyActive,
  makerEffectValue,
  type MakerEffectInstance,
} from '@wallpaperx/contracts/maker'
import { IconButton } from '@/components/ui/icon-button'
import type { MakerChange } from '@/hooks/use-maker-editor'
import {
  effectNote,
  isBindable,
  makerPropertyLabel,
  setEffectValue,
  toggleBinding,
} from '@/lib/maker'
import { cn } from '@/lib/utils'
import { EffectIcon } from './effect-icons'
import { EffectPropertyControl } from './effect-property-control'
import { ExposeToggle } from './expose-toggle'
import { InspectorRow } from './inspector-row'

interface EffectSettingsProps {
  layerId: number
  instance: MakerEffectInstance
  change: MakerChange
  onToggle: () => void
  onRemove: () => void
}

/** The open effect: its name, to hide or remove it, and a control per property it uses. */
export function EffectSettings({
  layerId,
  instance,
  change,
  onToggle,
  onRemove,
}: EffectSettingsProps) {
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
    <div
      role="group"
      aria-label={`${name} settings`}
      className="bg-muted/30 border-border rounded-lg border"
    >
      {/* Stays in view while the rows scroll, so the open effect's name and actions do too */}
      <div
        className={cn(
          // -top-3 takes up the scrolling panel's padding, so no row shows above it
          'bg-card sticky -top-3 z-10 flex items-center gap-2 rounded-t-lg py-1 pr-1 pl-1.5',
          properties.length > 0 && 'border-border border-b',
        )}
      >
        <span
          className="bg-muted/60 size-7 shrink-0 rounded-md p-0.5"
          data-play={instance.visible ? 'always' : 'never'}
        >
          <EffectIcon effect={instance.effect} className="size-full" />
        </span>
        <span
          className={cn(
            'min-w-0 flex-1 truncate text-sm font-medium',
            !instance.visible && 'text-muted-foreground',
          )}
        >
          {name}
        </span>
        <IconButton
          icon={instance.visible ? Eye : EyeOff}
          size="sm"
          aria-label={instance.visible ? `Hide ${name}` : `Show ${name}`}
          title={instance.visible ? 'Hide' : 'Show'}
          onClick={onToggle}
        />
        <IconButton
          icon={Trash2}
          size="sm"
          aria-label={`Remove ${name}`}
          title="Remove"
          className="hover:text-destructive"
          onClick={onRemove}
        />
      </div>
      {properties.length > 0 && (
        <div className="px-1.5 py-1.5">
          {note && <p className="text-muted-foreground px-1 pb-1 text-xs">{note}</p>}
          {properties.map((property) => {
            const changed = Object.hasOwn(instance.values, property.key)
            const bound = Boolean(instance.bindings?.[property.key])
            return (
              <InspectorRow
                key={property.key}
                label={property.label}
                // A pair sits beside its label, as Position's does; longer vectors need the full width
                stacked={property.control === 'vector' && property.size > 2}
                onReset={
                  changed
                    ? () =>
                        change((document) =>
                          setEffectValue(document, layerId, instance, property, property.default),
                        )
                    : undefined
                }
                trailing={
                  isBindable(property) ? (
                    <ExposeToggle
                      label={property.label}
                      exposed={bound}
                      onToggle={() =>
                        change((document) => toggleBinding(document, layerId, instance, property))
                      }
                    />
                  ) : exposable ? (
                    <span className="size-6" aria-hidden />
                  ) : undefined
                }
              >
                {(labelId) => (
                  <EffectPropertyControl
                    property={property}
                    value={makerEffectValue(instance, property)}
                    labelledBy={labelId}
                    onChange={(value) =>
                      change(
                        (document) => setEffectValue(document, layerId, instance, property, value),
                        { group: `${instance.id}:${property.key}` },
                      )
                    }
                  />
                )}
              </InspectorRow>
            )
          })}
        </div>
      )}
    </div>
  )
}
