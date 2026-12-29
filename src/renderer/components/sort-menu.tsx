import { ArrowDown, ArrowUp, ArrowUpDown, Check, ChevronDown } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import type { Option } from '@wallpaperx/contracts/remote'
import type { SortOrder } from '@wallpaperx/contracts/sort'
import { TileSizes } from '@/components/tile-sizes'

interface SortMenuProps<V extends string> {
  options: readonly (Option & { value: V })[]
  value: V | undefined
  onChange: (value: V) => void
  /** Left out where the order cannot be turned around, as on the Browse page. */
  order?: SortOrder
  onOrderChange?: (order: SortOrder) => void
}

/** The sort and the tile size, at the end of a `FilterBar`. */
export function SortMenu<V extends string>({
  options,
  value,
  onChange,
  order = 'desc',
  onOrderChange,
}: SortMenuProps<V>) {
  const Arrow = order === 'asc' ? ArrowUp : ArrowDown
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="hover:bg-foreground/5 focus-visible:ring-ring flex h-8 items-center gap-1.5 rounded-md px-2.5 text-sm font-medium whitespace-nowrap transition-colors focus-visible:ring-1 focus-visible:outline-none">
        <Arrow className="size-3.5" />
        {options.find((option) => option.value === value)?.label ?? value}
        <ChevronDown className="text-muted-foreground size-3.5" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-40">
        {options.map((option) => (
          <DropdownMenuItem
            key={option.value}
            onClick={() => onChange(option.value)}
            className="justify-between"
          >
            {option.label}
            {value === option.value && <Check className="text-primary" />}
          </DropdownMenuItem>
        ))}
        {onOrderChange && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => onOrderChange(order === 'asc' ? 'desc' : 'asc')}>
              <ArrowUpDown />
              {order === 'asc' ? 'Ascending' : 'Descending'}
            </DropdownMenuItem>
          </>
        )}
        <DropdownMenuSeparator />
        <TileSizes />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
