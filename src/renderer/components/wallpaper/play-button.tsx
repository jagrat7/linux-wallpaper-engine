import { useRef, useState } from 'react'
import { Loader2, Play, Square } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { useTargetScreen } from '@/hooks/use-target-screen'
import { BARE_BUTTON } from './bare-button'
import { DisplayMenuContent } from './display-menu-content'

interface PlayButtonProps {
  /** The wallpaper's name, for the button's accessible name. */
  title: string
  path: string
  onApply: (screen?: string) => Promise<void>
  onStop?: (screen?: string | string[]) => Promise<void>
  isApplying: boolean
  activeScreens?: string[]
  size?: 'icon' | 'icon-sm'
}

/** Applies the wallpaper under it, or stops it. With Ctrl or Shift held, a click asks for the screen first. */
export function PlayButton({
  title,
  path,
  onApply,
  onStop,
  isApplying,
  activeScreens = [],
  size = 'icon',
}: PlayButtonProps) {
  const button = useRef<HTMLButtonElement>(null)
  const [choosing, setChoosing] = useState(false)
  const { targetScreen, setTargetScreen } = useTargetScreen(path)
  const isActive = activeScreens.length > 0
  const label = isApplying
    ? 'Applying'
    : isActive
      ? 'Stop'
      : targetScreen
        ? `Apply to ${targetScreen}`
        : 'Apply'

  return (
    <div className="relative">
      <Button
        ref={button}
        variant="ghost"
        size={size}
        className={BARE_BUTTON}
        title={`${label}\nCtrl or Shift + click: choose a display`}
        aria-label={`${label} ${title}`}
        disabled={isApplying}
        onClick={(event) => {
          if (event.ctrlKey || event.shiftKey) setChoosing(true)
          else if (isActive && onStop) void onStop(activeScreens)
          else void onApply(targetScreen ?? undefined)
        }}
      >
        {isApplying ? (
          <Loader2 className="animate-spin" />
        ) : isActive ? (
          <Square className="fill-current" />
        ) : (
          <Play className="fill-current" />
        )}
      </Button>
      <DropdownMenu open={choosing} onOpenChange={setChoosing}>
        {/* Only the place the menu opens from: a real trigger would open it on every click */}
        <DropdownMenuTrigger asChild>
          <span aria-hidden className="pointer-events-none absolute inset-0" />
        </DropdownMenuTrigger>
        <DisplayMenuContent
          align="center"
          activeScreens={activeScreens}
          onApply={(screen) => {
            setTargetScreen(screen)
            return onApply(screen)
          }}
          onStop={onStop}
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            button.current?.focus({ preventScroll: true })
          }}
        />
      </DropdownMenu>
    </div>
  )
}
