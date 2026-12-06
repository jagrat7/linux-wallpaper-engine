import { Eye, EyeOff, SlidersHorizontal, Trash2 } from 'lucide-react'
import {
  findMakerEffect,
  isMakerPropertyActive,
  makerEffectValue,
  type MakerEffectInstance,
} from '@wallpaperx/contracts/maker'
import { SettingRow } from '@/components/settings/controls/setting-row-overlay'
import { IconButton } from '@/components/ui/icon-button'
import type { MakerChange } from '@/hooks/use-maker-editor'
import { isBindable, setEffectValue, toggleBinding } from '@/lib/maker'
import { EffectIcon } from './effect-icons'
import { EffectPropertyControl } from './effect-property-control'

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
    definition?.properties.filter((property) =>
      isMakerPropertyActive(instance, definition, property),
    ) ?? []

  return (
    <div
      role="group"
      aria-label={`${name} settings`}
      className="bg-card border-border rounded-lg border"
    >
      <div className="flex items-center gap-2 py-1 pr-1 pl-1.5">
        <span
          className="bg-muted/60 size-7 shrink-0 rounded-md p-0.5"
          data-play={instance.visible ? 'always' : 'never'}
        >
          <EffectIcon effect={instance.effect} className="size-full" />
        </span>
        <span className="min-w-0 flex-1 truncate text-sm font-medium">{name}</span>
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
        <div className="border-border space-y-0.5 border-t px-1 py-1.5">
          {properties.map((property) => {
            const changed = Object.hasOwn(instance.values, property.key)
            const bound = Boolean(instance.bindings?.[property.key])
            return (
              <SettingRow
                key={property.key}
                label={property.label}
                changed={changed}
                clearLabel="Reset to default"
                onClear={() =>
                  change((document) =>
                    setEffectValue(document, layerId, instance, property, property.default),
                  )
                }
                className="gap-3 bg-transparent px-2 py-1.5 ring-0"
              >
                <EffectPropertyControl
                  property={property}
                  value={makerEffectValue(instance, property)}
                  onChange={(value) =>
                    change((document) =>
                      setEffectValue(document, layerId, instance, property, value),
                    )
                  }
                />
                {isBindable(property) && (
                  <IconButton
                    icon={SlidersHorizontal}
                    size="sm"
                    pressed={bound}
                    aria-label={`Let people change ${property.label} in the wallpaper's settings`}
                    title={
                      bound
                        ? 'Shown in the wallpaper’s settings'
                        : 'Show in the wallpaper’s settings'
                    }
                    onClick={() =>
                      change((document) => toggleBinding(document, layerId, instance, property))
                    }
                  />
                )}
              </SettingRow>
            )
          })}
        </div>
      )}
    </div>
  )
}
