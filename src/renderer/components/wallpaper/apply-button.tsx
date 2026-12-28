import * as React from 'react'
import { Monitor, Loader2, ChevronDown, Square } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { lastAppliedTargetAtom } from '@/contexts/atoms/display-atoms'
import { useAtom, useAtomValue } from '@effect/atom-react'
import { dataOf, rpcQuery } from '@/lib/rpc'
import { cn } from '@/lib/utils'
import { resolveTargetScreen } from './wallpaper-actions.utils'

interface ApplyButtonProps {
  itemId: string
  onApply: (screen?: string) => Promise<void>
  onStop?: (screen?: string | string[]) => Promise<void>
  isApplying: boolean
  activeScreens?: string[]
  label?: string
  applyingLabel?: string
  size?: 'default' | 'sm' | 'lg' | 'icon' | 'icon-sm'
  /** `tile` is plain text over a picture, and a click anywhere on the tile that holds it applies. */
  variant?: 'button' | 'tile'
  className?: string
}

const tileButton = {
  apply:
    'h-7 min-w-0 justify-start px-0 text-[15px] font-semibold after:absolute after:inset-0 hover:bg-transparent hover:text-current focus-visible:ring-0 focus-visible:after:shadow-[inset_0_0_0_3px_var(--ring),inset_0_0_0_5px_var(--background)] has-[>svg]:px-0 dark:hover:bg-transparent',
  display:
    'relative size-7 rounded-md border-0 px-0 hover:bg-white/15 hover:text-white has-[>svg]:px-0 dark:hover:bg-white/15',
}

export function ApplyButton({
  itemId,
  onApply,
  onStop,
  isApplying,
  activeScreens = [],
  label = 'Apply',
  applyingLabel = 'Applying...',
  size = 'default',
  variant = 'button',
  className,
}: ApplyButtonProps) {
  const displays = useAtomValue(rpcQuery('display.list'), dataOf)
  const [lastApplied, setLastApplied] = useAtom(lastAppliedTargetAtom)
  const activeScreenSet = React.useMemo(() => new Set(activeScreens), [activeScreens])
  const isActive = activeScreenSet.size > 0

  const targetScreen = resolveTargetScreen(displays, lastApplied, itemId)
  // Show which screen Stop targets when it's not simply "everything"
  const stopLabel =
    displays && displays.length > 1 && activeScreens.length === 1
      ? `Stop · ${activeScreens[0]}`
      : 'Stop'

  const isTile = variant === 'tile'
  const look = isTile ? 'ghost' : isActive ? 'outline' : 'default'
  const text = isApplying
    ? applyingLabel
    : isActive
      ? stopLabel
      : targetScreen
        ? `${label} · ${targetScreen}`
        : label

  // Remember the user's pick so the main button targets it next time
  const handleApplyTo = (screen?: string) => {
    setLastApplied(screen ? { screen, itemId } : null)
    return onApply(screen)
  }

  return (
    <div className={className}>
      <div className="flex">
        <Button
          size={size}
          variant={look}
          className={cn(
            'flex-1 gap-2 rounded-r-none',
            isActive && 'text-destructive hover:bg-destructive/10 hover:text-destructive',
            isTile && tileButton.apply,
          )}
          title={isTile ? text : undefined}
          onClick={() =>
            isActive && onStop ? onStop(activeScreens) : onApply(targetScreen ?? undefined)
          }
          disabled={isApplying}
        >
          {isApplying ? (
            <Loader2 className="size-4 animate-spin" />
          ) : isActive ? (
            <Square className="size-4" />
          ) : (
            <Monitor className="size-4" />
          )}
          <span className="truncate">{text}</span>
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              size={size}
              variant={look}
              className={cn(
                'rounded-l-none border-l px-2',
                isActive
                  ? 'text-destructive hover:bg-destructive/10 hover:text-destructive'
                  : 'border-primary-foreground/20',
                isTile && tileButton.display,
              )}
              disabled={isApplying}
              aria-label="Choose a display"
            >
              <ChevronDown className="size-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-48">
            {displays && displays.length > 0 && (
              <>
                {displays.map((display) => {
                  const isDisplayActive = activeScreenSet.has(display.name)
                  return (
                    <DropdownMenuItem
                      key={display.name}
                      onClick={() =>
                        isDisplayActive && onStop
                          ? onStop(display.name)
                          : handleApplyTo(display.name)
                      }
                    >
                      {isDisplayActive ? (
                        <Square className="size-4" />
                      ) : (
                        <Monitor className="size-4" />
                      )}
                      {isDisplayActive ? `Stop on ${display.name}` : display.name}
                      {display.primary && (
                        <span className="text-muted-foreground ml-auto text-xs">Primary</span>
                      )}
                    </DropdownMenuItem>
                  )
                })}
                <DropdownMenuSeparator />
              </>
            )}
            <DropdownMenuItem
              onClick={() => (isActive && onStop ? onStop(activeScreens) : handleApplyTo())}
            >
              {isActive ? <Square className="size-4" /> : <Monitor className="size-4" />}
              {isActive ? 'Stop all' : 'All displays'}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  )
}
