import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { Check, ImageIcon, ListVideo, Pause, Play, Shuffle, Square } from 'lucide-react'
import {
  WALLPAPER_APPLY_FAILED_MESSAGE,
  type ApplyResult,
  type WallpaperKind,
} from '@wallpaperx/contracts/wallpaper'
import { ErrorMessage } from '@/components/error-message'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { BackendNotInstalledDialog } from '@/components/wallpaper/backend-not-installed-dialog'
import { DebugLogDialog } from '@/components/wallpaper/debug-log-dialog'
import { WallpaperSettings } from '@/components/wallpaper/details-card/wallpaper-settings'
import { useGlass } from '@/hooks/use-glass'
import { useWallpapers } from '@/hooks/use-wallpapers'
import { rpcCall, rpcQuery } from '@/lib/rpc'
import { cn } from '@/lib/utils'
import { screenTitle, type ScreenView } from './display-map'
import { WallpaperPicker } from './wallpaper-picker'

type ScreenAction =
  | { kind: 'show'; backgroundId: string; wallpaperKind: WallpaperKind }
  | { kind: 'random' }
  | { kind: 'playlist'; playlistId: string }
  | { kind: 'pause' | 'resume' | 'stop'; screens: string[] }

// `screen` left out means every screen
const runAction = (action: ScreenAction, screen?: string): Promise<ApplyResult> => {
  switch (action.kind) {
    case 'show':
      return rpcCall('wallpaper.setWallpaper', { backgroundId: action.backgroundId, screen })
    case 'random':
      return rpcCall('wallpaper.random', { screen })
    case 'playlist':
      return rpcCall('playlist.start', { playlistId: action.playlistId, screen })
    case 'pause':
      return rpcCall('wallpaper.pause', { screen: action.screens })
    case 'resume':
      return rpcCall('wallpaper.resume', { screen: action.screens })
    default:
      return rpcCall('wallpaper.stopWalpaper', { screen: action.screens })
  }
}

const names = (views: ScreenView[]) => views.map(({ display }) => display.name)

interface ScreenPanelProps {
  /** The screens it controls: one, or every one of them. */
  screens: ScreenView[]
  /** Controls every screen at once, as one. */
  all: boolean
}

/** Controls for one screen, or for all of them. Give it a `key` per target, so a result never outlives it. */
export function ScreenPanel({ screens, all }: ScreenPanelProps) {
  const glass = useGlass()
  const [picking, setPicking] = useState(false)
  const { wallpapers } = useWallpapers()
  const { data: playlists = [] } = useQuery(rpcQuery('playlist.list'))
  const { data: settings } = useQuery(rpcQuery('settings.get'))

  const [first] = screens
  const screen = all ? undefined : first.display.name
  const action = useMutation({ mutationFn: (next: ScreenAction) => runAction(next, screen) })

  const wallpaperOn = ({ active }: ScreenView) =>
    wallpapers.find(({ path }) => path === active?.wallpaper.backgroundId)
  const active = screens.filter((view) => view.active)
  // A still image has nothing to pause
  const pausable = active.filter((view) => wallpaperOn(view)?.kind !== 'image')
  const paused = pausable.length > 0 && pausable.every((view) => view.active?.paused)

  const single = all ? undefined : first
  // A deleted playlist keeps playing without its details in `playlist`, so its id decides
  const wallpaper = single && !single.active?.playlistId ? wallpaperOn(single) : undefined

  const { data: result, variables: ran } = action
  const failed = result?.success === false && !result.missingBackend
  const error =
    action.error?.message ?? (failed ? (result.error ?? WALLPAPER_APPLY_FAILED_MESSAGE) : null)
  // Only a random pick says what it was; a playlist always needs Wallpaper Engine's backend
  const missingKind = ran?.kind === 'show' ? ran.wallpaperKind : result?.wallpaperKind
  // Screens started together share a process, which pauses as a whole
  const alsoChanged =
    result?.success && ran && (ran.kind === 'pause' || ran.kind === 'resume')
      ? (result.screens ?? []).filter((name) => !ran.screens.includes(name))
      : []
  const started = ran?.kind === 'show' || ran?.kind === 'random' || ran?.kind === 'playlist'

  return (
    <section
      aria-label={all ? 'All displays' : first.label}
      className={cn('border-border bg-card rounded-xl border p-4', glass)}
    >
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-semibold">{all ? 'All displays' : first.label}</h2>
            {single?.display.primary && <Badge variant="secondary">Primary</Badge>}
            {single && (
              <span className="text-muted-foreground text-sm">
                {single.display.resolution} · {single.display.refreshRate} Hz
              </span>
            )}
          </div>
          <p className="text-muted-foreground mt-1 flex items-center gap-1.5 text-sm">
            {single?.playlist && <ListVideo className="size-3.5 shrink-0" />}
            <span className="truncate">
              {single
                ? screenTitle(single)
                : `${active.length} of ${screens.length} showing a wallpaper`}
            </span>
            {paused && <span className="shrink-0">· Paused</span>}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" onClick={() => setPicking(true)} disabled={action.isPending}>
            <ImageIcon />
            Choose wallpaper
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="sm" variant="outline" disabled={action.isPending}>
                <ListVideo />
                Playlist
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              className="scrollbar-styled max-h-72 w-56 overflow-y-auto"
            >
              {playlists.map(({ id, name, items }) => (
                <DropdownMenuItem
                  key={id}
                  disabled={items.length === 0}
                  onClick={() => action.mutate({ kind: 'playlist', playlistId: id })}
                >
                  <span className="truncate">{name}</span>
                  {screens.every(({ playlist }) => playlist?.id === id) ? (
                    <Check className="ml-auto" />
                  ) : (
                    <span className="text-muted-foreground ml-auto text-xs">{items.length}</span>
                  )}
                </DropdownMenuItem>
              ))}
              {playlists.length > 0 && <DropdownMenuSeparator />}
              <DropdownMenuItem asChild>
                <Link to="/playlists/editor">New playlist</Link>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <Button
            size="sm"
            variant="outline"
            onClick={() => action.mutate({ kind: 'random' })}
            disabled={action.isPending}
          >
            <Shuffle />
            Random
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              action.mutate({ kind: paused ? 'resume' : 'pause', screens: names(pausable) })
            }
            disabled={action.isPending || pausable.length === 0}
          >
            {paused ? <Play /> : <Pause />}
            {paused ? 'Resume' : 'Pause'}
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => action.mutate({ kind: 'stop', screens: names(active) })}
            disabled={action.isPending || active.length === 0}
          >
            <Square />
            Stop
          </Button>
        </div>
      </div>

      <ErrorMessage
        message={error}
        setMessage={action.reset}
        className="bg-destructive/10 mt-3 mb-0"
      />
      {alsoChanged.length > 0 && (
        <p role="status" className="text-muted-foreground mt-3 text-sm">
          {alsoChanged.join(', ')} {ran?.kind === 'pause' ? 'paused' : 'resumed'} too, because these
          displays were started together.
        </p>
      )}

      {single?.playlist && (
        <Button asChild size="sm" variant="link" className="mt-2 px-0">
          <Link to="/playlists/editor" search={{ id: single.playlist.id }}>
            Edit playlist
          </Link>
        </Button>
      )}
      {wallpaper && <WallpaperSettings key={wallpaper.path} wallpaper={wallpaper} />}

      <Dialog open={picking} onOpenChange={setPicking}>
        <DialogContent className="flex h-[80vh] max-w-[min(56rem,calc(100vw_-_2rem))] flex-col">
          <DialogHeader>
            <DialogTitle>Choose a wallpaper</DialogTitle>
            <DialogDescription>
              {settings?.windowMode
                ? 'It will open in the window. Still images cannot, so they are not listed.'
                : `It will show on ${all ? 'all displays' : first.label}.`}
            </DialogDescription>
          </DialogHeader>
          <WallpaperPicker
            currentPath={wallpaper?.path}
            onPick={({ path, kind }) => {
              setPicking(false)
              action.mutate({ kind: 'show', backgroundId: path, wallpaperKind: kind })
            }}
          />
        </DialogContent>
      </Dialog>
      <BackendNotInstalledDialog
        open={result?.missingBackend === true}
        onOpenChange={action.reset}
        kind={missingKind ?? 'wallpaper-engine'}
      />
      {settings?.debugMode && started && result?.success && (
        <DebugLogDialog open onClose={action.reset} screen={first.display.name} />
      )}
    </section>
  )
}
