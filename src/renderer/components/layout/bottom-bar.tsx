import { useNavigate, useRouterState } from '@tanstack/react-router'
import { useAtomValue } from '@effect/atom-react'
import { Compass, Images, ListVideo, Monitor, Settings, WandSparkles } from 'lucide-react'
import { IconButton } from '@/components/ui/icon-button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { dataOf, rpcQuery } from '@/lib/rpc'
import { StatusBar } from './bottom-status-bar'

const PAGES = [
  { to: '/', icon: Images, label: 'Installed' },
  { to: '/workshop', icon: Compass, label: 'Browse' },
  { to: '/playlists', icon: ListVideo, label: 'Playlists' },
  { to: '/create', icon: WandSparkles, label: 'Create' },
  { to: '/displays', icon: Monitor, label: 'Displays' },
  { to: '/settings', icon: Settings, label: 'Settings' },
] as const

/** The app's pages and what plays on each screen, floating over the bottom of every page. */
export function BottomBar() {
  const navigate = useNavigate()
  const currentPath = useRouterState({ select: (state) => state.location.pathname })
  const settings = useAtomValue(rpcQuery('settings.get'), dataOf)

  return (
    <div className="bar-zone absolute inset-x-4 bottom-0 z-20 flex justify-center pb-4">
      <footer className="glass-bar flex max-w-full overflow-hidden rounded-xl [--bar-away:calc(100%+1rem)]">
        <nav
          aria-label="Pages"
          className="scrollbar-styled flex h-11 max-w-full shrink-0 items-center gap-1 overflow-x-auto px-1.5"
        >
          {PAGES.map((page) => {
            // A page's own sub-pages, such as the playlist or project editor, keep it lit
            const isCurrent =
              currentPath === page.to || (page.to !== '/' && currentPath.startsWith(`${page.to}/`))
            return (
              <Tooltip key={page.to}>
                <TooltipTrigger asChild>
                  <IconButton
                    icon={page.icon}
                    aria-label={page.label}
                    aria-current={isCurrent ? 'page' : undefined}
                    onClick={() => navigate({ to: page.to })}
                    className="text-foreground/90 hover:bg-foreground/5 aria-[current]:bg-foreground/15 w-9 shrink-0 [&>svg]:size-5"
                  />
                </TooltipTrigger>
                <TooltipContent sideOffset={8}>{page.label}</TooltipContent>
              </Tooltip>
            )
          })}
        </nav>
        {settings?.showStatusBar && <StatusBar />}
      </footer>
      <div className="bar-edge bottom-0" />
    </div>
  )
}
