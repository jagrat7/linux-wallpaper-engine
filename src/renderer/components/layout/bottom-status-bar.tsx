import { Volume2, VolumeX } from 'lucide-react'
import { IconButton } from '@/components/ui/icon-button'
import { useAtomSet, useAtomValue } from '@effect/atom-react'
import { dataOf, rpcMutation, rpcQuery } from '@/lib/rpc'
import type { ActiveWallpaperEntry } from '@wallpaperx/contracts/wallpaper'
import { ScreenStatus } from './screen-status'

const updateSettingsAtom = rpcMutation('settings.update', { invalidates: ['settings.get'] })

const NO_WALLPAPERS: ActiveWallpaperEntry[] = []

/** What each screen plays, with its own pause and stop, and one mute for all of them. */
export function StatusBar() {
  const activeWallpapers =
    useAtomValue(rpcQuery('wallpaper.getActiveWallpaper'), dataOf) ?? NO_WALLPAPERS
  const activePlaylists = useAtomValue(rpcQuery('playlist.active'), dataOf)
  const displays = useAtomValue(rpcQuery('display.list'), dataOf)
  const settings = useAtomValue(rpcQuery('settings.get'), dataOf)
  const updateSettings = useAtomSet(updateSettingsAtom)

  if (!displays) return null

  // A wallpaper can still play on a screen that is no longer listed
  const screens = [
    ...new Set([
      ...displays.map((display) => display.name),
      ...activeWallpapers.map((wallpaper) => wallpaper.screen),
    ]),
  ]

  return (
    <div className="border-border flex min-w-0 items-center border-l">
      <div className="scrollbar-styled flex min-w-0 overflow-x-auto">
        {(screens.length > 0 ? screens : ['No Display']).map((screen) => (
          <ScreenStatus
            key={screen}
            screen={screen}
            wallpaper={activeWallpapers.find((entry) => entry.screen === screen)}
            playlist={activePlaylists?.find((entry) => entry.screen === screen)}
          />
        ))}
      </div>
      <IconButton
        icon={settings?.silent ? VolumeX : Volume2}
        aria-label={settings?.silent ? 'Unmute' : 'Mute'}
        title={settings?.silent ? 'Unmute' : 'Mute'}
        disabled={activeWallpapers.length === 0 || !settings}
        onClick={() => settings && updateSettings({ silent: !settings.silent })}
        className="text-foreground/90 hover:bg-foreground/5 mx-1.5 shrink-0"
      />
    </div>
  )
}
