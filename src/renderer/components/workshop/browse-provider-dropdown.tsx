import { useNavigate } from '@tanstack/react-router'
import { useAtomValue } from '@effect/atom-react'
import { useSetAtom } from 'jotai'
import { Check, ChevronDown } from 'lucide-react'
import { providerDescriptor } from '@wallpaperx/contracts/provider'
import { REMOTE_IDS, type RemoteId } from '@wallpaperx/contracts/remote'
import { ProviderIcon } from '@/components/providers/provider-icon'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { workshopSearchQueryAtom } from '@/contexts/atoms/workshop-atoms'
import { dataOf, rpcQuery } from '@/lib/rpc'

/**
 * Which provider's online catalog the Browse page shows, one at a time. Every
 * provider with a catalog is listed; the ones this version has no remote for
 * yet (`remote.list`) are there but cannot be picked.
 */
export function BrowseProviderDropdown({ remote }: { remote: RemoteId }) {
  const navigate = useNavigate()
  const setSearch = useSetAtom(workshopSearchQueryAtom)
  const available = useAtomValue(rpcQuery('remote.list'), dataOf) ?? []
  const current = providerDescriptor(remote)

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          aria-label={`Provider: ${current.label}`}
          className="text-muted-foreground hover:text-foreground -ml-2 h-7 gap-1.5 px-2 font-normal"
        >
          <ProviderIcon id={remote} className="size-4" />
          {current.label}
          <ChevronDown className="size-3.5 opacity-50" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="border-border bg-popover/95 min-w-[200px] rounded-xl backdrop-blur-xl"
      >
        <DropdownMenuLabel className="text-muted-foreground/60 text-[10px] tracking-widest uppercase">
          Provider
        </DropdownMenuLabel>
        <DropdownMenuSeparator className="bg-border/50" />
        {REMOTE_IDS.map((id) => {
          const ready = available.includes(id)
          return (
            <DropdownMenuItem
              key={id}
              disabled={!ready}
              onSelect={() => {
                // A new source starts with no search, even one typed there before
                setSearch({ remote: id, query: '' })
                void navigate({ to: '/workshop', search: { remote: id } })
              }}
              className="gap-2 rounded-lg"
            >
              <ProviderIcon id={id} className="size-4" />
              <span className="flex-1">{providerDescriptor(id).label}</span>
              {!ready && <span className="text-muted-foreground text-xs">Coming soon</span>}
              {id === remote && <Check className="text-primary size-3.5" />}
            </DropdownMenuItem>
          )
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
