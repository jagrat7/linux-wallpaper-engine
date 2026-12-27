import { useAtomSet, useAtomValue } from '@effect/atom-react'
import { Grid2x2, Grid3x3, Square, type LucideIcon } from 'lucide-react'
import { DropdownMenuGroup, DropdownMenuItem } from '@/components/ui/dropdown-menu'
import {
  WALLPAPER_GRID_DENSITY_OPTIONS,
  type WallpaperGridDensity,
} from '@wallpaperx/contracts/grid'
import { dataOf, rpcMutation, rpcQuery } from '@/lib/rpc'
import { cn } from '@/lib/utils'

const TILE_ICONS: Record<WallpaperGridDensity, LucideIcon> = {
  compact: Grid3x3,
  medium: Grid2x2,
  large: Square,
}

const updateSettingsAtom = rpcMutation('settings.update', { invalidates: ['settings.get'] })

/** The size of the tiles in every wallpaper grid. Picking one keeps the menu open, so the grid behind it shows the change. */
export function TileSizes() {
  const current = useAtomValue(rpcQuery('settings.get'), dataOf)?.wallpaperGridDensity
  const updateSettings = useAtomSet(updateSettingsAtom)
  return (
    <DropdownMenuGroup
      aria-label="Tiles"
      className="flex items-center justify-between gap-4 pl-2 text-sm"
    >
      Tiles
      <div className="flex gap-0.5">
        {WALLPAPER_GRID_DENSITY_OPTIONS.map(({ label, value }) => {
          const Icon = TILE_ICONS[value]
          return (
            <DropdownMenuItem
              key={value}
              role="menuitemradio"
              aria-checked={value === current}
              aria-label={label}
              title={label}
              onSelect={(event) => {
                event.preventDefault()
                updateSettings({ wallpaperGridDensity: value })
              }}
              className={cn('size-8 justify-center p-0', value === current && 'bg-accent')}
            >
              <Icon className={cn(value === current && 'text-primary')} />
            </DropdownMenuItem>
          )
        })}
      </div>
    </DropdownMenuGroup>
  )
}
