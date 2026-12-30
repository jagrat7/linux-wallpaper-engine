import { useNavigate } from '@tanstack/react-router'
import { useAtomSet, useAtomValue } from '@effect/atom-react'
import { providerDescriptor } from '@wallpaperx/contracts/provider'
import { REMOTE_IDS, type RemoteId } from '@wallpaperx/contracts/remote'
import { ProviderIcon } from '@/components/providers/provider-icon'
import { workshopSearchQueryAtom } from '@/contexts/atoms/workshop-atoms'
import { dataOf, rpcMutation, rpcQuery } from '@/lib/rpc'
import { cn } from '@/lib/utils'

const openExternalAtom = rpcMutation('window.openExternal')

/** The online catalogs, one of which Browse shows. While Steam is closed, its button is dimmed, and starts it. */
export function BrowseSources({ remote }: { remote: RemoteId }) {
  const navigate = useNavigate()
  const setSearch = useAtomSet(workshopSearchQueryAtom)
  const openExternal = useAtomSet(openExternalAtom)
  const available = useAtomValue(rpcQuery('remote.list'), dataOf)
  const steam = useAtomValue(rpcQuery('remote.status', { remote: 'steam' }), dataOf)
  const steamClosed = steam?.state === 'unavailable'

  return (
    <div role="group" aria-label="Source" className="flex items-center gap-0.5">
      {REMOTE_IDS.map((id) => {
        const { label } = providerDescriptor(id)
        const starts = id === 'steam' && steamClosed
        return (
          <button
            key={id}
            type="button"
            title={starts ? 'Start Steam' : label}
            aria-label={starts ? `${label}, start Steam` : label}
            aria-pressed={id === remote}
            disabled={available && !available.includes(id)}
            onClick={() => {
              if (starts) openExternal({ url: 'steam://open/main' })
              if (id === remote) return
              // A new source starts with no search, even one typed there before
              setSearch({ remote: id, query: '' })
              void navigate({ to: '/workshop', search: { remote: id } })
            }}
            className="text-muted-foreground hover:text-foreground aria-pressed:bg-foreground/10 aria-pressed:text-foreground focus-visible:ring-ring flex size-8 items-center justify-center rounded-md transition-colors focus-visible:ring-1 focus-visible:outline-none disabled:opacity-50"
          >
            <ProviderIcon id={id} className={cn('size-4', starts && 'opacity-40')} />
          </button>
        )
      })}
    </div>
  )
}
