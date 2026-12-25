import type * as React from 'react'
import { ChevronDown, SlidersHorizontal, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'
import { useBrowseControls } from '@/contexts/workshop-search-context'
import { FilterSection } from '@/components/wallpaper/filter-section'
import type { RemoteId } from '@wallpaperx/contracts/remote'

/** The filters `remote` offers (`remote.controls`), one section each, and the values picked. */
export function WorkshopFiltersDropdown({ remote }: { remote: RemoteId }) {
  const { controls, filters, toggleFilter, clearFilters } = useBrowseControls(remote)

  const activeFilterCount = Object.values(filters).reduce((sum, values) => sum + values.length, 0)

  const handleClearAll = (e: React.MouseEvent) => {
    e.stopPropagation()
    clearFilters()
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className={cn(
            'h-8 gap-1.5 rounded-lg px-3 text-xs font-medium tracking-wide transition-all duration-200',
            'bg-secondary/50 ring-border/40 hover:bg-secondary hover:ring-border ring-1',
          )}
        >
          <SlidersHorizontal className="size-3.5" />
          <span className="hidden sm:inline">
            {activeFilterCount > 0 ? `${activeFilterCount} Filters` : 'Filters'}
          </span>
          <ChevronDown className="size-3 opacity-50" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="border-border bg-popover scrollbar-styled w-56 rounded-xl"
      >
        <div className="flex items-center justify-between px-2 py-1.5">
          <span className="text-muted-foreground/60 text-[10px] tracking-widest uppercase">
            Filters
          </span>
          {activeFilterCount > 0 && (
            <Button
              variant="ghost"
              size="sm"
              className="hover:text-destructive h-5 px-1.5 text-[10px]"
              onClick={handleClearAll}
            >
              <X className="mr-1 size-3" />
              Clear All
            </Button>
          )}
        </div>

        {controls?.filters.map((field) => {
          const selected = filters[field.key] ?? []
          return (
            <FilterSection
              key={field.key}
              label={field.label}
              items={field.options.map((option) => ({ key: option.value, label: option.label }))}
              selected={selected}
              onToggle={(value) => toggleFilter(field, value)}
              multi={field.multi}
              badge={
                selected.length > 0 ? (
                  <span className="text-primary">{selected.length} selected</span>
                ) : undefined
              }
            />
          )
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
