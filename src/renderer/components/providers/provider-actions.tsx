import { useNavigate } from '@tanstack/react-router'
import { useMutation } from '@tanstack/react-query'
import { ArrowRight, ExternalLink } from 'lucide-react'
import type { ProviderSnapshot } from '@wallpaperx/contracts/provider'
import type { ProviderState } from '@wallpaperx/contracts/utils/provider-state'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { rpcMutation } from '@/lib/rpc'
import { browseRoute } from '@/lib/utils'

const COMING_NOTE = 'Not available in this version yet'

/** What can be done with a provider in its state: browse it, install its backend, or nothing yet. */
export function ProviderActions({
  snapshot,
  state,
}: {
  snapshot: ProviderSnapshot
  state: ProviderState
}) {
  const navigate = useNavigate()
  const openExternal = useMutation(rpcMutation('window.openExternal'))

  if (state === 'coming') {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          {/* A disabled button gets no pointer events, so the tooltip hangs on this wrapper */}
          <span tabIndex={0} className="shrink-0">
            <Button size="sm" variant="outline" disabled>
              Set up
            </Button>
          </span>
        </TooltipTrigger>
        <TooltipContent>{COMING_NOTE}</TooltipContent>
      </Tooltip>
    )
  }

  if (state === 'needs-backend') {
    const missing = snapshot.backends.find((entry) => !entry.installed)?.backend
    if (!missing) return null
    return (
      <Button
        size="sm"
        className="shrink-0"
        onClick={() => openExternal.mutate({ url: missing.docsUrl })}
      >
        <ExternalLink />
        How to install
      </Button>
    )
  }

  const browse = browseRoute(snapshot.id)
  if (!browse) return null
  return (
    <Button size="sm" variant="outline" className="shrink-0" onClick={() => navigate(browse)}>
      Browse
      <ArrowRight />
    </Button>
  )
}
