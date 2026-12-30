import { Folder } from 'lucide-react'
import type { ComponentType, SVGProps } from 'react'
import type { ProviderId } from '@wallpaperx/contracts/provider'
import { BjarneoIcon } from '@/components/icons/bjarneo'
import { DharmxIcon } from '@/components/icons/dharmx'
import { SteamIcon } from '@/components/icons/steam'
import { WallhavenIcon } from '@/components/icons/wallhaven'

const PROVIDER_ICONS: Record<ProviderId, ComponentType<SVGProps<SVGSVGElement>>> = {
  steam: SteamIcon,
  wallhaven: WallhavenIcon,
  dharmx: DharmxIcon,
  bjarneo: BjarneoIcon,
  local: Folder,
}

export function ProviderIcon({ id, className }: { id: ProviderId; className?: string }) {
  const Icon = PROVIDER_ICONS[id]
  return <Icon className={className} aria-hidden />
}
