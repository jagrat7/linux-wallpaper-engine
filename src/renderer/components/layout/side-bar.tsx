import { useNavigate, useRouterState } from '@tanstack/react-router'
import { Compass, Download, ListVideo, Monitor, Settings, WandSparkles } from 'lucide-react'
import logoImage from '../../../../assets/transparent-logo.png'
import {
  Sidebar as SidebarPrimitive,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from '@/components/ui/sidebar'
import { cn } from '@/lib/utils'
import { useTheme } from '../theme-provider'

const navItems = [
  { to: '/', icon: Download, label: 'Installed' },
  { to: '/workshop', icon: Compass, label: 'Browse' },
  { to: '/playlists', icon: ListVideo, label: 'Playlists' },
  { to: '/create', icon: WandSparkles, label: 'Create' },
  { to: '/displays', icon: Monitor, label: 'Displays' },
  { to: '/settings', icon: Settings, label: 'Settings' },
] as const

interface SidebarProps {
  className?: string
}

export function Sidebar({ className }: SidebarProps) {
  const router = useRouterState()
  const navigate = useNavigate()
  const currentPath = router.location.pathname
  const isLightTheme = useTheme().mode.includes('light')
  return (
    <SidebarPrimitive collapsible="icon" className={cn('', className)}>
      <SidebarHeader className="gap-0 p-0">
        <div className="border-border/65 flex h-12 items-center justify-center border-b px-2 group-data-[collapsible=icon]:px-0">
          <div
            className={cn(
              'flex shrink-0 items-center justify-center rounded-md p-1',
              isLightTheme && 'invert-[0.1]',
            )}
          >
            <img src={logoImage} alt="Wallpaper Engine Logo" className="size-7 object-contain" />
          </div>
        </div>
      </SidebarHeader>

      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupContent>
            <SidebarMenu>
              {navItems.map((item) => {
                // A page's own sub-pages, such as the playlist or project editor, keep it lit
                const isActive =
                  currentPath === item.to ||
                  (item.to !== '/' && currentPath.startsWith(`${item.to}/`))
                return (
                  <SidebarMenuItem key={item.to}>
                    <SidebarMenuButton
                      isActive={isActive}
                      tooltip={item.label}
                      onClick={() => navigate({ to: item.to })}
                    >
                      <item.icon className="size-4" />
                      <span>{item.label}</span>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                )
              })}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>

      <SidebarFooter className="group-data-[collapsible=icon]:hidden">
        <div className="p-2">
          <div className="text-muted-foreground text-xs">
            <p>linux-wallpaperengine</p>
            <p className="mt-0.5 opacity-60">v1.0.0</p>
          </div>
        </div>
      </SidebarFooter>
    </SidebarPrimitive>
  )
}
