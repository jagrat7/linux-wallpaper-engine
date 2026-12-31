import type { ComponentProps } from 'react'
import { useAtomValue } from '@effect/atom-react'
import { Monitor, Square } from 'lucide-react'
import {
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu'
import { dataOf, rpcQuery } from '@/lib/rpc'

interface DisplayMenuContentProps extends ComponentProps<typeof DropdownMenuContent> {
  activeScreens: string[]
  onApply: (screen?: string) => Promise<void>
  onStop?: (screen?: string | string[]) => Promise<void>
}

/** The screens to apply something to, or to stop it on. */
export function DisplayMenuContent({
  activeScreens,
  onApply,
  onStop,
  ...props
}: DisplayMenuContentProps) {
  const displays = useAtomValue(rpcQuery('display.list'), dataOf)
  const isActive = activeScreens.length > 0

  return (
    <DropdownMenuContent align="start" className="w-48" {...props}>
      {displays && displays.length > 0 && (
        <>
          {displays.map((display) => {
            const isDisplayActive = activeScreens.includes(display.name)
            return (
              <DropdownMenuItem
                key={display.name}
                onClick={() =>
                  isDisplayActive && onStop ? onStop(display.name) : onApply(display.name)
                }
              >
                {isDisplayActive ? <Square className="size-4" /> : <Monitor className="size-4" />}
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
      <DropdownMenuItem onClick={() => (isActive && onStop ? onStop(activeScreens) : onApply())}>
        {isActive ? <Square className="size-4" /> : <Monitor className="size-4" />}
        {isActive ? 'Stop all' : 'All displays'}
      </DropdownMenuItem>
    </DropdownMenuContent>
  )
}
