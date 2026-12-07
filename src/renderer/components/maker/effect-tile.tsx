import { Eye, EyeOff } from 'lucide-react'
import { findMakerEffect, type MakerEffectInstance } from '@wallpaperx/contracts/maker'
import { IconTile } from '@/components/ui/icon-tile'
import { SortableHandle, SortableItem } from '@/components/ui/sortable'
import { cn } from '@/lib/utils'
import { EffectIcon } from './effect-icons'

interface EffectTileProps {
  instance: MakerEffectInstance
  open: boolean
  autoFocus?: boolean
  onSelect: () => void
  onToggle: () => void
  onRemove: () => void
}

/** An effect on the layer as a tile: click to open it, drag to reorder, the eye to hide it. */
export function EffectTile({
  instance,
  open,
  autoFocus,
  onSelect,
  onToggle,
  onRemove,
}: EffectTileProps) {
  const name = findMakerEffect(instance.effect)?.name ?? instance.effect

  return (
    <SortableItem value={String(instance.id)} className="group/effect">
      <SortableHandle asChild>
        <IconTile
          icon={<EffectIcon effect={instance.effect} />}
          label={name}
          selected={open}
          dimmed={!instance.visible}
          aria-label={instance.visible ? name : `${name}, hidden`}
          aria-expanded={open}
          autoFocus={autoFocus}
          className="cursor-pointer active:cursor-grabbing"
          onClick={onSelect}
          onKeyDown={(event) => {
            if (event.key === 'Delete' || event.key === 'Backspace') onRemove()
          }}
        />
      </SortableHandle>
      <button
        type="button"
        aria-label={instance.visible ? `Hide ${name}` : `Show ${name}`}
        onClick={onToggle}
        className={cn(
          'bg-popover text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 absolute top-0 right-0 flex size-5 items-center justify-center rounded-full border shadow-xs transition-opacity outline-none group-hover/effect:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 [&>svg]:size-3',
          instance.visible && 'opacity-0',
        )}
      >
        {instance.visible ? <Eye aria-hidden /> : <EyeOff aria-hidden />}
      </button>
    </SortableItem>
  )
}
