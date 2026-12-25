import { ShieldCheck } from 'lucide-react'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { useAtomSet, useAtomValue } from '@effect/atom-react'
import { dataOf, rpcMutation, rpcQuery } from '@/lib/rpc'
import { findOptionValue } from '@/lib/utils'
import {
  COMPATIBILITY_OPTIONS,
  type CompatibilityStatus,
} from '@wallpaperx/contracts/compatibility'
import type { WallpaperKey } from '@wallpaperx/contracts/provider'

const setCompatibilityAtom = rpcMutation('wallpaper.setCompatibility', {
  invalidates: ['wallpaper.getCompatibilityMap', 'wallpaper.getScanReport'],
})

export function CompatibilitySection({ wallpaperId }: { wallpaperId: WallpaperKey }) {
  const compatibilityMap = useAtomValue(rpcQuery('wallpaper.getCompatibilityMap'), dataOf)
  const setCompatibility = useAtomSet(setCompatibilityAtom)

  const currentStatus: CompatibilityStatus = compatibilityMap?.[wallpaperId] ?? 'unknown'

  return (
    <div className="border-border mt-4 border-t pt-4">
      <div className="flex items-center justify-between">
        <span className="text-muted-foreground flex items-center gap-2 text-sm">
          <ShieldCheck className="size-4" />
          Compatibility
        </span>
        <Select
          value={currentStatus}
          onValueChange={(value) => {
            const status = findOptionValue(COMPATIBILITY_OPTIONS, value)
            if (status) setCompatibility({ id: wallpaperId, status })
          }}
        >
          <SelectTrigger className="h-8 w-32 text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {COMPATIBILITY_OPTIONS.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                <span className="flex min-w-0 items-center gap-2">
                  <span className={`size-2 shrink-0 rounded-full ${option.bgColor}`} />
                  <span className="truncate">{option.label}</span>
                </span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </div>
  )
}
