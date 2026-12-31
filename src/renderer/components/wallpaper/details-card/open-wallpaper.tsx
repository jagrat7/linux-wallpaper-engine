import { useCallback, useEffect, useRef, useState } from 'react'
import { Info, Settings, X } from 'lucide-react'
import { ErrorMessage } from '@/components/error-message'
import { Button } from '@/components/ui/button'
import type { WallpaperActions } from '@/hooks/use-wallpaper-actions'
import type { Wallpaper } from '@wallpaperx/contracts/wallpaper'
import { PlayButton } from '../play-button'
import { BARE_BUTTON } from '../bare-button'
import { WallpaperDownloadButton } from '../wallpaper-download-button'

const APPEAR = 'animate-in fade-in fill-mode-backwards delay-200 duration-200'

interface OpenWallpaperProps {
  wallpaper: Wallpaper
  actions: WallpaperActions
  onClose: () => void
  settingsOpen: boolean
  onToggleSettings: () => void
}

/** The picture of the open wallpaper, over the tile it grew from: close, settings, and Apply or Download. */
export function OpenWallpaper({
  wallpaper,
  actions,
  onClose,
  settingsOpen,
  onToggleSettings,
}: OpenWallpaperProps) {
  const picture = useRef<HTMLDivElement>(null)
  const [opener] = useState(() => document.activeElement)
  const { path, activeScreens, isApplying, downloadPercent, error } = actions.stateOf(wallpaper)
  const settingsLabel = path ? 'Settings' : 'Details'
  const { clearError } = actions
  const dismissError = useCallback(() => clearError(wallpaper), [clearError, wallpaper])

  useEffect(() => {
    picture.current?.focus({ preventScroll: true })
    return () => {
      // Focus is on the body once the buttons that held it are gone. The tile is inert until then
      requestAnimationFrame(() => {
        if (document.activeElement === document.body && opener instanceof HTMLElement)
          opener.focus({ preventScroll: true })
      })
    }
  }, [opener])

  return (
    <div
      ref={picture}
      role="group"
      aria-label={wallpaper.title}
      tabIndex={-1}
      className="absolute inset-0 outline-none"
    >
      {wallpaper.thumbnail && (
        <img
          src={wallpaper.thumbnail}
          alt=""
          draggable={false}
          className="size-full object-cover"
        />
      )}
      <Button
        variant="ghost"
        size="icon"
        className={`${BARE_BUTTON} ${APPEAR} absolute top-2 right-2`}
        title="Close"
        aria-label="Close"
        onClick={onClose}
      >
        <X />
      </Button>
      <div className="absolute inset-x-2 bottom-2 flex flex-col items-center">
        <ErrorMessage
          message={error}
          setMessage={dismissError}
          className="bg-background/90 max-w-full"
        />
        <div className={`${APPEAR} flex gap-1`}>
          <Button
            variant="ghost"
            size="icon"
            className={BARE_BUTTON}
            title={settingsLabel}
            aria-label={`${settingsLabel} of ${wallpaper.title}`}
            aria-expanded={settingsOpen}
            onClick={onToggleSettings}
          >
            {path ? <Settings /> : <Info />}
          </Button>
          {path ? (
            <PlayButton
              title={wallpaper.title}
              path={path}
              onApply={(screen) => actions.apply(wallpaper, screen)}
              onStop={actions.stop}
              isApplying={isApplying}
              activeScreens={activeScreens}
            />
          ) : (
            <WallpaperDownloadButton
              size="icon"
              title={wallpaper.title}
              downloading={downloadPercent !== null}
              percent={downloadPercent}
              onClick={() => void actions.download(wallpaper)}
            />
          )}
        </div>
      </div>
    </div>
  )
}
