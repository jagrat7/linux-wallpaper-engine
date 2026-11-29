import { ShieldCheck } from 'lucide-react'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { useMutation, useQuery } from '@tanstack/react-query'
import { invalidate, rpcMutation, rpcQuery } from '@/lib/rpc'
import { findOptionValue } from '@/lib/utils'
import {
  COMPATIBILITY_OPTIONS,
  type CompatibilityStatus,
} from '../../../../shared/contracts/compatibility'

export function CompatibilitySection({ wallpaperPath }: { wallpaperPath: string }) {
  const { data: overrides } = useQuery({
    ...rpcQuery('wallpaper.getOverrides', { path: wallpaperPath }),
    enabled: !!wallpaperPath,
  })

  const setCompatibility = useMutation({
    ...rpcMutation('wallpaper.setCompatibility'),
    onSuccess: () => {
      void invalidate('wallpaper.getOverrides', { path: wallpaperPath })
      void invalidate('wallpaper.getCompatibilityMap')
    },
  })

  const currentStatus: CompatibilityStatus = overrides?.compatibility ?? 'unknown'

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
            if (status) setCompatibility.mutate({ path: wallpaperPath, status })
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
