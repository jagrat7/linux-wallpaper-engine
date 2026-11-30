import { useNavigate } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { CloudOff, GitBranch } from 'lucide-react'
import { EmptyState } from '@/components/empty-state'
import { SteamIcon } from '@/components/icons/steam'
import { Button } from '@/components/ui/button'
import { rpcQuery } from '@/lib/rpc'
import { providerDescriptor } from '@wallpaperx/contracts/provider'
import type { RemoteId } from '@wallpaperx/contracts/remote'

interface WorkshopConnectionPromptProps {
  remote: RemoteId
  message: string
}

/** Why `remote`'s online catalog cannot be browsed right now; with no git repositories, a way to add one. */
export function WorkshopConnectionPrompt({ remote, message }: WorkshopConnectionPromptProps) {
  const navigate = useNavigate()
  const { data: settings } = useQuery({ ...rpcQuery('settings.get'), enabled: remote === 'git' })

  if (remote === 'steam') {
    return <EmptyState icon={SteamIcon} title="Steam client not found" description={message} />
  }
  if (remote === 'git' && settings?.gitRepositories.length === 0) {
    return (
      <EmptyState
        icon={GitBranch}
        title="No git repositories yet"
        action={
          <Button
            variant="outline"
            size="sm"
            onClick={() => navigate({ to: '/settings', search: { configure: 'git' } })}
          >
            Add repositories
          </Button>
        }
      />
    )
  }
  return (
    <EmptyState
      icon={CloudOff}
      title={`${providerDescriptor(remote).label} can't be reached`}
      description={message}
    />
  )
}
