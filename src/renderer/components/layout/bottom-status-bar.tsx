import { useState } from 'react'
import {
  ChevronRight,
  ListVideo,
  Monitor,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Square,
  Volume2,
  VolumeX,
} from 'lucide-react'
import { useNavigate } from '@tanstack/react-router'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useAtomSet, useAtomValue } from '@effect/atom-react'
import { dataOf, rpcMutation, rpcQuery } from '@/lib/rpc'
import { cn } from '@/lib/utils'

// Single source of truth for the bar height; app-shell exposes it as --status-bar-h
export const STATUS_BAR_HEIGHT = '2.5rem'

const stopAtom = rpcMutation('wallpaper.stopWalpaper', {
  invalidates: ['wallpaper.getActiveWallpaper', 'playlist.active'],
})
const stopPlaylistAtom = rpcMutation('playlist.stop', {
  invalidates: ['wallpaper.getActiveWallpaper', 'playlist.active'],
})
const stepAtom = rpcMutation('playlist.step')
const pauseAtom = rpcMutation('wallpaper.pause')
const resumeAtom = rpcMutation('wallpaper.resume')
const updateSettingsAtom = rpcMutation('settings.update', { invalidates: ['settings.get'] })

interface StatusBarProps {
  className?: string
}

interface ScreenWallpaper {
  screen: string
  title: string
}

interface ScreenPlaylist {
  screen: string
  name: string
}

// Tooltip shown on the multi-screen badge, summarizing what runs where
function buildScreensTooltip(
  activeWallpapers: ScreenWallpaper[],
  activePlaylists: ScreenPlaylist[],
): string {
  return activeWallpapers
    .map(({ screen, title }) => {
      const playlist = activePlaylists.find((entry) => entry.screen === screen)
      return playlist ? `${screen}: ${playlist.name} › ${title}` : `${screen}: ${title}`
    })
    .join('\n')
}

export function StatusBar({ className }: StatusBarProps) {
  const activeWallpapers = useAtomValue(rpcQuery('wallpaper.getActiveWallpaper'), dataOf) ?? []

  const displays = useAtomValue(rpcQuery('display.list'), dataOf) ?? []
  const settings = useAtomValue(rpcQuery('settings.get'), dataOf)
  const activePlaylists = useAtomValue(rpcQuery('playlist.active'), dataOf) ?? []

  const stopWallpaper = useAtomSet(stopAtom, { mode: 'promise' })
  const stopPlaylist = useAtomSet(stopPlaylistAtom, { mode: 'promise' })
  const step = useAtomSet(stepAtom)
  const pause = useAtomSet(pauseAtom, { mode: 'promise' })
  const resume = useAtomSet(resumeAtom, { mode: 'promise' })
  const [pauseFailure, setPauseFailure] = useState<{ key: string; message: string } | null>(null)
  const updateSettings = useAtomSet(updateSettingsAtom, { mode: 'promise' })
  const navigate = useNavigate()

  // Get the primary display or first display
  const primaryDisplay = displays.find((d) => d.primary) ?? displays[0]

  // Get the active wallpaper for the primary display
  const activeWallpaper =
    activeWallpapers.find((w) => w.screen === primaryDisplay?.name) ?? activeWallpapers[0]

  // Get the wallpaper title from the API response
  const wallpaperTitle = activeWallpaper?.title ?? 'Unknown'

  // Playlist driving the shown wallpaper's screen, if any
  const activePlaylist = activePlaylists.find((entry) => entry.screen === activeWallpaper?.screen)
  const isPaused = activeWallpaper?.paused ?? false
  // A pause/resume failure only describes the wallpaper and state it happened in
  const pauseKey = activeWallpaper
    ? `${activeWallpaper.screen}|${activeWallpaper.wallpaper.backgroundId}|${isPaused}`
    : null
  const pauseError = pauseFailure?.key === pauseKey ? pauseFailure.message : null

  const hasMultipleScreens = displays.length > 1
  const otherActiveCount = activeWallpapers.filter(
    (w) => w.screen !== activeWallpaper?.screen,
  ).length
  const screensTooltip = buildScreensTooltip(activeWallpapers, activePlaylists)

  const handleOpenDetails = () => {
    if (!activeWallpaper) return
    // backgroundId is the wallpaper's absolute path; the grid matches on the folder name id
    const wallpaperId = activeWallpaper.wallpaper.backgroundId.split('/').filter(Boolean).pop()
    if (!wallpaperId) return
    void navigate({ to: '/', search: { wallpaper: wallpaperId } })
  }

  const handleStop = async () => {
    if (!activeWallpaper) return
    if (activePlaylist) {
      await stopPlaylist({
        playlistId: activePlaylist.id,
        screen: activeWallpaper.screen,
      })
    } else {
      await stopWallpaper({ screen: activeWallpaper.screen })
    }
  }

  // The queries refresh from the applied event the switch announces
  const handleStep = (direction: 'next' | 'previous') => {
    if (activePlaylist) step({ direction, screens: [activePlaylist.screen] })
  }

  const handleMuteToggle = async () => {
    if (!settings) return

    // Toggle between silent mode and normal volume; the settings refetch once it is saved
    await updateSettings({
      silent: !settings.silent,
    })
  }

  // Active-state queries refresh from the service's paused/resumed invalidation events
  const handlePauseToggle = async () => {
    if (!activeWallpaper || !pauseKey) return
    const toggle = isPaused ? resume : pause
    const result = await toggle({ screen: activeWallpaper.screen })
    setPauseFailure(
      result.success
        ? null
        : {
            key: pauseKey,
            message: result.error ?? `Failed to ${isPaused ? 'resume' : 'pause'}`,
          },
    )
  }

  return (
    <footer
      className={cn(
        'border-border bg-sidebar flex items-center justify-between border-t px-4',
        className,
      )}
      style={{ height: STATUS_BAR_HEIGHT }}
    >
      <div className="flex items-center gap-4">
        <div className="text-muted-foreground flex items-center gap-2 text-sm">
          <Monitor className="size-3.5" />
          <span>{activeWallpaper?.screen ?? primaryDisplay?.name ?? 'No Display'}</span>
          {hasMultipleScreens && (
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="bg-secondary rounded-full px-1.5 py-0.5 text-xs">
                  {activeWallpapers.length}/{displays.length} active
                </span>
              </TooltipTrigger>
              <TooltipContent className="whitespace-pre-line">{screensTooltip}</TooltipContent>
            </Tooltip>
          )}
        </div>
        <div className="bg-border h-4 w-px" />
        <div className="flex items-center gap-2">
          {activeWallpaper ? (
            <>
              <div className={cn('size-2 rounded-full', isPaused ? 'bg-warning' : 'bg-success')} />
              {activePlaylist ? (
                <div className="text-muted-foreground flex items-center gap-1 text-sm">
                  <button
                    type="button"
                    onClick={() => navigate({ to: '/playlists' })}
                    className="hover:text-foreground flex items-center gap-1 transition-colors hover:underline"
                  >
                    <ListVideo className="size-3.5" />
                    {activePlaylist.name}
                  </button>
                  <ChevronRight className="size-3 opacity-60" />
                  <button
                    type="button"
                    onClick={handleOpenDetails}
                    className="hover:text-foreground transition-colors hover:underline"
                  >
                    {activePlaylist.title ?? wallpaperTitle}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={handleOpenDetails}
                  className="text-muted-foreground hover:text-foreground text-sm transition-colors hover:underline"
                >
                  {wallpaperTitle}
                </button>
              )}
              {otherActiveCount > 0 && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span className="text-muted-foreground/70 text-xs">
                      +{otherActiveCount} more
                    </span>
                  </TooltipTrigger>
                  <TooltipContent className="whitespace-pre-line">{screensTooltip}</TooltipContent>
                </Tooltip>
              )}
            </>
          ) : (
            <>
              <div className="bg-muted-foreground/50 size-2 rounded-full" />
              <span className="text-muted-foreground text-sm">No active wallpaper</span>
            </>
          )}
        </div>
      </div>

      <div className="flex items-center gap-1">
        {activePlaylist && (
          <Button
            variant="ghost"
            size="icon-sm"
            className="size-7"
            onClick={() => handleStep('previous')}
            title="Previous wallpaper"
          >
            <SkipBack className="size-3.5" />
          </Button>
        )}
        <Button
          variant="ghost"
          size="icon-sm"
          className="size-7"
          onClick={handlePauseToggle}
          disabled={!activeWallpaper}
          title={pauseError ?? (isPaused ? 'Resume wallpaper' : 'Pause wallpaper')}
        >
          {isPaused ? (
            <Play className={cn('size-3.5', pauseError && 'text-destructive')} />
          ) : (
            <Pause className={cn('size-3.5', pauseError && 'text-destructive')} />
          )}
        </Button>
        {activePlaylist && (
          <Button
            variant="ghost"
            size="icon-sm"
            className="size-7"
            onClick={() => handleStep('next')}
            title="Next wallpaper"
          >
            <SkipForward className="size-3.5" />
          </Button>
        )}
        <Button
          variant="ghost"
          size="icon-sm"
          className="size-7"
          onClick={handleMuteToggle}
          disabled={!activeWallpaper || !settings}
          title={settings?.silent ? 'Unmute' : 'Mute'}
        >
          {settings?.silent ? <VolumeX className="size-3.5" /> : <Volume2 className="size-3.5" />}
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          className="size-7"
          onClick={handleStop}
          disabled={!activeWallpaper}
          title="Stop wallpaper"
        >
          <Square className="size-3.5" />
        </Button>
      </div>
    </footer>
  )
}
