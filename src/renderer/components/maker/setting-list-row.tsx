import { GripVertical, X } from 'lucide-react'
import type { MakerUserProperty } from '@wallpaperx/contracts/maker'
import { IconButton } from '@/components/ui/icon-button'
import { SortableHandle, SortableItem } from '@/components/ui/sortable'
import { settingLabel } from '@/lib/maker-user-settings'
import { propertyWords } from '@/lib/property-text'
import { cn } from '@/lib/utils'

/** One entry in the list of the wallpaper's settings: pick, drag or remove it. */
export function SettingListRow({
  property: { name, type, text },
  picked,
  onPick,
  onRemove,
}: {
  property: MakerUserProperty
  picked: boolean
  onPick: () => void
  onRemove: () => void
}) {
  const label = settingLabel(type)
  const title = propertyWords(text) || label
  return (
    <SortableItem
      value={name}
      className={cn(
        'group/row flex items-center gap-1 rounded-md pr-1',
        picked ? 'bg-accent' : 'hover:bg-accent/50',
      )}
    >
      <SortableHandle
        aria-label={`Move ${title}`}
        className="text-muted-foreground flex size-6 shrink-0 cursor-grab items-center justify-center"
      >
        <GripVertical className="size-3.5" />
      </SortableHandle>
      <button
        type="button"
        aria-pressed={picked}
        onClick={onPick}
        className="flex min-w-0 flex-1 items-baseline gap-2 py-1.5 text-left text-xs"
      >
        <span className="min-w-0 truncate">{title}</span>
        <span
          className={cn(
            'ml-auto shrink-0',
            !picked && 'text-muted-foreground group-hover/row:text-foreground',
          )}
        >
          {label}
        </span>
      </button>
      <IconButton
        icon={X}
        size="sm"
        aria-label={`Remove ${title} from the wallpaper's settings`}
        title="Remove"
        className="size-6 [&>svg]:size-3.5"
        onClick={onRemove}
      />
    </SortableItem>
  )
}
