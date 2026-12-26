import * as React from 'react'
import { cn } from '@/lib/utils'
import { BottomBar } from './bottom-bar'
import { useAtomValue } from '@effect/atom-react'
import { dataOf, rpcQuery } from '@/lib/rpc'
import { WallpaperBackground } from '@/components/wallpaper/wallpaper-background'
import { UpdateReminderBanner } from '@/components/update-reminder-banner'
import { ScanReminderBanner } from '@/components/scan-reminder-banner'

interface AppShellProps {
  children: React.ReactNode
  className?: string
}

export function AppShell({ children, className }: AppShellProps) {
  const settings = useAtomValue(rpcQuery('settings.get'), dataOf)
  const autoHide = settings?.autoHideBars === 'both' ? 'top bottom' : settings?.autoHideBars

  return (
    <div
      className="bg-background relative flex h-screen w-full flex-col overflow-hidden"
      data-auto-hide={autoHide}
    >
      {settings?.dynamicBackground && <WallpaperBackground />}
      <div className="relative z-10 flex min-h-0 flex-1 flex-col">
        <div className="bar-reveal flex flex-col gap-2 px-4 pt-4 empty:hidden">
          <UpdateReminderBanner />
          <ScanReminderBanner />
        </div>
        <main
          className={cn(
            'scrollbar-styled min-h-0 flex-1 overflow-auto px-[2.5%] pb-(--bottom-bar-space)',
            // A page can size itself to the room between the banners and the bottom bar, as 100cqh
            '[container-type:size]',
            // What the keyboard focuses scrolls clear of the bars floating over the page
            'scroll-pt-(--filter-bar-space) scroll-pb-(--bottom-bar-space)',
            className,
          )}
        >
          {children}
        </main>
      </div>
      <BottomBar />
    </div>
  )
}
