import { useState } from 'react'
import { ListVideo, Monitor, Pause, Play, Square } from 'lucide-react'
import { useNavigate } from '@tanstack/react-router'
import { useAtomSet } from '@effect/atom-react'
import { IconButton } from '@/components/ui/icon-button'
import { WallpaperThumbnail } from '@/components/wallpaper/wallpaper-thumbnail'
import { useStaticFrame } from '@/hooks/use-static-frame'
import { mediaUrl } from '@/lib/platform'
import { rpcMutation } from '@/lib/rpc'
import { cn } from '@/lib/utils'
import type { ActiveWallpaperEntry } from '@wallpaperx/contracts/wallpaper'

const stopAtom = rpcMutation('wallpaper.stopWalpaper', {
  invalidates: ['wallpaper.getActiveWallpaper', 'playlist.active'],
})
const stopPlaylistAtom = rpcMutation('playlist.stop', {
  invalidates: ['wallpaper.getActiveWallpaper', 'playlist.active'],
})
const pauseAtom = rpcMutation('wallpaper.pause')
const resumeAtom = rpcMutation('wallpaper.resume')
const button = 'text-foreground/90 hover:bg-foreground/5 shrink-0'

interface ScreenStatusProps {
  screen: string
  wallpaper: ActiveWallpaperEntry | undefined
  playlist: { id: string; name: string } | undefined
}

/** One screen's spot, as wide with nothing playing as with a wallpaper, so the bar stays put. */
export function ScreenStatus({ screen, wallpaper, playlist }: ScreenStatusProps) {
  const navigate = useNavigate()
  const stopWallpaper = useAtomSet(stopAtom)
  const stopPlaylist = useAtomSet(stopPlaylistAtom)
  const pause = useAtomSet(pauseAtom, { mode: 'promise' })
  const resume = useAtomSet(resumeAtom, { mode: 'promise' })
  const [pauseFailure, setPauseFailure] = useState<{ key: string; message: string } | null>(null)

  // A small still, so an animated preview doesn't play in the bar all the time
  const picture = useStaticFrame(wallpaper ? mediaUrl(wallpaper.thumbnail) : null)

  const spot = '@container flex h-11 w-60 min-w-28 shrink items-center'

  if (!wallpaper) {
    return (
      <div role="group" aria-label={screen} title={screen} className={spot}>
        <Monitor className="text-muted-foreground mx-3 size-5 shrink-0" />
        <div className="hidden min-w-0 flex-col text-xs @min-[10rem]:flex">
          <span className="truncate text-[0.8125rem]">No active wallpaper</span>
          <span className="text-foreground/80 truncate">{screen}</span>
        </div>
      </div>
    )
  }

  const { paused, title } = wallpaper
  // A pause/resume failure only describes the wallpaper and state it happened in
  const pauseKey = `${wallpaper.wallpaper.backgroundId}|${paused}`
  const pauseError = pauseFailure?.key === pauseKey ? pauseFailure.message : null

  const openDetails = () => {
    // backgroundId is the wallpaper's absolute path; the grid matches on the folder name id
    const wallpaperId = wallpaper.wallpaper.backgroundId.split('/').filter(Boolean).pop()
    if (wallpaperId) void navigate({ to: '/', search: { wallpaper: wallpaperId } })
  }

  // Active-state queries refresh from the service's paused/resumed invalidation events
  const togglePause = async () => {
    const result = await (paused ? resume : pause)({ screen })
    setPauseFailure(
      result.success
        ? null
        : {
            key: pauseKey,
            message: result.error ?? `Failed to ${paused ? 'resume' : 'pause'}`,
          },
    )
  }

  // The backend rotates a playlist's wallpapers itself, so the picture and title are only the
  // one it started with: the playlist's name stands in for them
  const name = playlist?.name ?? title

  return (
    <div role="group" aria-label={screen} className={spot}>
      <button
        type="button"
        onClick={() => (playlist ? navigate({ to: '/playlists' }) : openDetails())}
        aria-label={name}
        title={`${name}\n${screen}`}
        className="focus-visible:ring-ring hover:bg-foreground/5 flex h-full min-w-0 flex-1 items-center text-left transition-colors focus-visible:ring-2 focus-visible:outline-none focus-visible:ring-inset"
      >
        <WallpaperThumbnail
          src={wallpaper.thumbnail && picture?.url}
          alt=""
          containerClassName="size-11 shrink-0"
        />
        <div className="hidden min-w-0 flex-col pr-1.5 pl-2.5 text-xs @min-[10rem]:flex">
          <span className="flex min-w-0 items-center gap-1 text-[0.8125rem] font-semibold">
            {playlist && <ListVideo className="size-3.5 shrink-0" />}
            <span className="truncate">{name}</span>
          </span>
          <span className="text-foreground/80 truncate">{screen}</span>
        </div>
      </button>
      <IconButton
        icon={paused ? Play : Pause}
        aria-label={paused ? 'Resume wallpaper' : 'Pause wallpaper'}
        title={pauseError ?? (paused ? 'Resume wallpaper' : 'Pause wallpaper')}
        onClick={togglePause}
        className={cn(button, pauseError && 'text-destructive hover:text-destructive')}
      />
      <IconButton
        icon={Square}
        aria-label="Stop wallpaper"
        title="Stop wallpaper"
        onClick={() =>
          playlist ? stopPlaylist({ playlistId: playlist.id, screen }) : stopWallpaper({ screen })
        }
        className={cn(button, 'mr-1')}
      />
    </div>
  )
}
