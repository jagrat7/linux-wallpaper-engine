import { ChevronRight, Eye, EyeOff, SlidersHorizontal, X } from 'lucide-react'
import {
  findMakerEffect,
  isMakerPropertyActive,
  makerEffectValue,
  type MakerEffectInstance,
} from '@wallpaperx/contracts/maker'
import { SettingRow } from '@/components/settings/controls/setting-row-overlay'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { IconButton } from '@/components/ui/icon-button'
import { SortableHandle, SortableItem } from '@/components/ui/sortable'
import type { MakerChange } from '@/hooks/use-maker-editor'
import { changeEffect, isBindable, removeEffect, setEffectValue, toggleBinding } from '@/lib/maker'
import { cn } from '@/lib/utils'
import { EffectPropertyControl } from './effect-property-control'

interface EffectCardProps {
  layerId: number
  instance: MakerEffectInstance
  change: MakerChange
  defaultOpen: boolean
}

/** One effect on a layer: its header to drag, toggle and remove it, and its properties. */
export function EffectCard({ layerId, instance, change, defaultOpen }: EffectCardProps) {
  const definition = findMakerEffect(instance.effect)
  const name = definition?.name ?? instance.effect
  const properties =
    definition?.properties.filter((property) =>
      isMakerPropertyActive(instance, definition, property),
    ) ?? []

  return (
    <SortableItem value={String(instance.id)}>
      <Collapsible
        defaultOpen={defaultOpen}
        className={cn(
          'bg-card border-border rounded-lg border transition-opacity',
          !instance.visible && 'opacity-60',
        )}
      >
        <div className="flex items-center gap-1 py-1 pr-1 pl-1.5">
          <SortableHandle aria-label={`Move ${name}`} />
          <CollapsibleTrigger className="group/trigger flex min-w-0 flex-1 items-center gap-1.5 py-1 text-left text-sm font-medium">
            <ChevronRight
              className="text-muted-foreground size-3.5 shrink-0 transition-transform group-data-[state=open]/trigger:rotate-90"
              aria-hidden
            />
            <span className="truncate">{name}</span>
          </CollapsibleTrigger>
          <IconButton
            icon={instance.visible ? Eye : EyeOff}
            size="sm"
            aria-label={instance.visible ? `Hide ${name}` : `Show ${name}`}
            title={instance.visible ? 'Hide' : 'Show'}
            onClick={() =>
              change((document) =>
                changeEffect(document, layerId, instance.id, (effect) => ({
                  ...effect,
                  visible: !effect.visible,
                })),
              )
            }
          />
          <IconButton
            icon={X}
            size="sm"
            aria-label={`Remove ${name}`}
            title="Remove"
            onClick={() => change((document) => removeEffect(document, layerId, instance.id))}
          />
        </div>
        <CollapsibleContent className="border-border space-y-0.5 border-t px-1 py-1.5">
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
        </CollapsibleContent>
      </Collapsible>
    </SortableItem>
  )
}
