import { Folder, GitBranch, Image, Palette, type LucideIcon } from 'lucide-react'
import type { ComponentType, SVGProps } from 'react'
import type { ProviderId } from '@wallpaperx/contracts/provider'
import { SteamIcon } from '@/components/icons/steam'

const PROVIDER_ICONS: Record<ProviderId, LucideIcon | ComponentType<SVGProps<SVGSVGElement>>> = {
  steam: SteamIcon,
  wallhaven: Image,
  dharmx: GitBranch,
  bjarneo: GitBranch,
  local: Folder,
  theme: Palette,
}

export function ProviderIcon({ id, className }: { id: ProviderId; className?: string }) {
  const Icon = PROVIDER_ICONS[id]
  return <Icon className={className} aria-hidden />
}
