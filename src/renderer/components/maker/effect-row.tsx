import { use } from 'react'
import { Eye, EyeOff, Trash2 } from 'lucide-react'
import { findMakerEffect, type MakerEffectInstance } from '@wallpaperx/contracts/maker'
import { IconButton } from '@/components/ui/icon-button'
import { SortableHandle, SortableItem } from '@/components/ui/sortable'
import { cn } from '@/lib/utils'
import { EffectIcon } from './effect-icons'
import { OwnEffectsContext } from './own-effects'
import { PartRow, REVEAL } from './part-row'

interface EffectRowProps {
  layerId: number
  instance: MakerEffectInstance
  selected: boolean
  onSelect: () => void
  onToggle: () => void
  onRemove: () => void
}

/** An effect under its picture in the layer list: pick it, drag it, hide it or remove it. */
export function EffectRow({
  layerId,
  instance,
  selected,
  onSelect,
  onToggle,
  onRemove,
}: EffectRowProps) {
  const { effects } = use(OwnEffectsContext)
  const name = findMakerEffect(instance.effect, effects)?.name ?? instance.effect

  return (
    <SortableItem value={String(instance.id)}>
      <PartRow
        part={`${layerId}:${instance.id}`}
        icon={
          <span className="bg-muted/60 size-5 shrink-0 rounded p-px" data-play="hover">
            <EffectIcon effect={instance.effect} className="size-full" />
          </span>
        }
        label={name}
        dimmed={!instance.visible}
        selected={selected}
        onSelect={onSelect}
        onKeyDown={(event) => {
          if (event.key === 'Delete' || event.key === 'Backspace') {
            event.preventDefault()
            onRemove()
          }
        }}
        handle={<SortableHandle aria-label={`Move ${name}`} />}
        actions={
          <>
            <IconButton
              icon={instance.visible ? Eye : EyeOff}
              size="sm"
              className={cn(instance.visible && REVEAL)}
              aria-label={instance.visible ? `Hide ${name}` : `Show ${name}`}
              title={instance.visible ? 'Hide' : 'Show'}
              onClick={onToggle}
            />
            <IconButton
              icon={Trash2}
              size="sm"
              className={cn(REVEAL, 'hover:text-destructive')}
              aria-label={`Remove ${name}`}
              title="Remove"
              onClick={onRemove}
            />
          </>
        }
      />
    </SortableItem>
  )
}
