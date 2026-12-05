import { CloudOff } from 'lucide-react'
import { EmptyState } from '@/components/empty-state'
import { SteamIcon } from '@/components/icons/steam'
import { providerDescriptor } from '@wallpaperx/contracts/provider'
import type { RemoteId } from '@wallpaperx/contracts/remote'

interface WorkshopConnectionPromptProps {
  remote: RemoteId
  message: string
}

/** Why `remote`'s online catalog cannot be browsed right now. */
export function WorkshopConnectionPrompt({ remote, message }: WorkshopConnectionPromptProps) {
  return remote === 'steam' ? (
    <EmptyState icon={SteamIcon} title="Steam client not found" description={message} />
  ) : (
    <EmptyState
      icon={CloudOff}
      title={`${providerDescriptor(remote).label} can't be reached`}
      description={message}
    />
  )
}
