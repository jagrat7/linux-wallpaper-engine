import { useAtomValue } from '@effect/atom-react'
import { createFileRoute, Link } from '@tanstack/react-router'
import { AlertCircle, Loader2 } from 'lucide-react'
import { z } from 'zod'
import type { Display } from '@wallpaperx/contracts/display'
import { WINDOW_SCREEN } from '@wallpaperx/contracts/wallpaper'
import { DisplayMap, type ScreenView } from '@/components/displays/display-map'
import { ScreenPanel } from '@/components/displays/screen-panel'
import { EmptyState } from '@/components/empty-state'
import { PageHeader } from '@/components/page-header'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useGlass } from '@/hooks/use-glass'
import { dataOf, errorOf, isLoading, rpcQuery } from '@/lib/rpc'
import { cn } from '@/lib/utils'

const ALL = 'all'

export const Route = createFileRoute('/displays')({
  component: DisplaysPage,
  // The selected screen's name, or `all`; the primary one when left out
  validateSearch: z.object({ screen: z.string().optional() }),
})

// Window mode draws in one window, which stands in for every screen
const windowOf = (displays: Display[]): Display[] =>
  displays.slice(0, 1).map((display) => ({ ...display, name: WINDOW_SCREEN, primary: false }))

function DisplaysPage() {
  const glass = useGlass()
  const { screen: requested } = Route.useSearch()
  const navigate = Route.useNavigate()

  const displaysResult = useAtomValue(rpcQuery('display.list'))
  const displays = dataOf(displaysResult)
  const error = errorOf(displaysResult)
  const session = useAtomValue(rpcQuery('display.session'), dataOf)
  const settings = useAtomValue(rpcQuery('settings.get'), dataOf)
  const activeWallpapers = useAtomValue(rpcQuery('wallpaper.getActiveWallpaper'), dataOf) ?? []
  const activePlaylists = useAtomValue(rpcQuery('playlist.active'), dataOf) ?? []

  if (isLoading(displaysResult)) {
    return (
      <div className="text-muted-foreground flex flex-col items-center justify-center py-20">
        <Loader2 className="mb-4 size-8 animate-spin" />
        <p>Detecting displays...</p>
      </div>
    )
  }

  if (error || !displays?.length) {
    return (
      <EmptyState
        icon={AlertCircle}
        title={error ? 'Failed to detect displays' : 'No displays detected'}
        description={error?.message}
      />
    )
  }

  const windowMode = settings?.windowMode ?? false
  const screens = (windowMode ? windowOf(displays) : displays).map((display): ScreenView => ({
    display,
    label: windowMode ? 'Window' : display.name,
    active: activeWallpapers.find(({ screen }) => screen === display.name),
    playlist: activePlaylists.find(({ screen }) => screen === display.name),
  }))

  const all = requested === ALL && screens.length > 1
  const selected =
    screens.find(({ display }) => display.name === requested) ??
    screens.find(({ display }) => display.primary) ??
    screens[0]
  const select = (screen: string) => navigate({ search: { screen }, replace: true })

  return (
    <div className="p-6">
      <PageHeader
        title="Displays"
        action={session && <Badge variant="secondary">{session.type.toUpperCase()}</Badge>}
      />

      <div className={cn('border-border bg-card mb-4 rounded-xl border p-4', glass)}>
        <div className="mb-4 flex min-h-8 items-center justify-between gap-4">
          {windowMode ? (
            <p className="text-muted-foreground text-sm">
              Window mode is on, so wallpapers open in one window instead of on your displays.{' '}
              <Link to="/settings" className="text-foreground underline underline-offset-4">
                Change it in Settings
              </Link>
            </p>
          ) : (
            <h2 className="text-muted-foreground text-sm font-medium">Monitor layout</h2>
          )}
          {screens.length > 1 && (
            <Button
              size="sm"
              variant={all ? 'default' : 'outline'}
              aria-pressed={all}
              onClick={() => select(all ? selected.display.name : ALL)}
            >
              All displays
            </Button>
          )}
        </div>
        <DisplayMap
          screens={screens}
          isSelected={(name) => all || name === selected.display.name}
          onSelect={select}
        />
      </div>

      <ScreenPanel
        key={all ? ALL : selected.display.name}
        screens={all ? screens : [selected]}
        all={all}
      />
    </div>
  )
}
