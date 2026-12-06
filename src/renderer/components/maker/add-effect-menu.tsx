import { Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { MAKER_EFFECT_GROUPS } from '@/lib/maker'

const groupLabel = (group: string) => group.charAt(0).toUpperCase() + group.slice(1)

/** The catalog's effects by group, to add one to the selected image layer. */
export function AddEffectMenu({
  onAdd,
  disabled,
}: {
  onAdd: (effect: string) => void
  disabled?: boolean
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="xs" variant="ghost" disabled={disabled}>
          <Plus />
          Add effect
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="scrollbar-styled max-h-96 w-60 overflow-y-auto">
        {MAKER_EFFECT_GROUPS.map(({ group, effects }, index) => (
          <DropdownMenuGroup key={group}>
            {index > 0 && <DropdownMenuSeparator />}
            <DropdownMenuLabel className="text-muted-foreground text-xs">
              {groupLabel(group)}
            </DropdownMenuLabel>
            {effects.map((effect) => (
              <DropdownMenuItem
                key={effect.id}
                onClick={() => onAdd(effect.id)}
                title={effect.description}
              >
                {effect.name}
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
