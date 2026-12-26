import { type ReactNode, useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { motion } from 'framer-motion'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { GLASS_CLASS } from '@/hooks/use-glass'
import { useAtomValue } from '@effect/atom-react'
import { dataOf, rpcQuery } from '@/lib/rpc'
import { type Wallpaper } from '../wallpaper-card'
import { WallpaperThumbnail } from '../wallpaper-thumbnail'
import { WallpaperMetadata } from './wallpaper-metadata'
import { WallpaperTags } from './wallpaper-tags'

interface WallpaperDetailsShellProps {
  wallpaper: Wallpaper
  onClose: () => void
  actions: ReactNode
  children?: ReactNode
}

export function WallpaperDetailsShell({
  wallpaper,
  onClose,
  actions,
  children,
}: WallpaperDetailsShellProps) {
  const settings = useAtomValue(rpcQuery('settings.get'), dataOf)
  const panel = useRef<HTMLDivElement>(null)
  const [opener] = useState(() => document.activeElement)

  // The panel comes after every card, so the keyboard couldn't reach it from the card that opened it
  useEffect(() => {
    panel.current?.focus({ preventScroll: true })
    return () => {
      // Focus is on the body once the panel that held it is gone
      if (document.activeElement === document.body && opener instanceof HTMLElement)
        opener.focus({ preventScroll: true })
    }
  }, [opener])

  return (
    <motion.div
      id="wallpaper-details"
      ref={panel}
      tabIndex={-1}
      // Keep opacity in Motion's frame loop to avoid a flash at native completion.
      style={{ opacity: 'var(--details-opacity)' }}
      initial={{ '--details-opacity': 0, x: 32 }}
      animate={{ '--details-opacity': 1, x: 0 }}
      exit={{ '--details-opacity': 0 }}
      transition={{ duration: 0.3, ease: 'easeOut' }}
      className={cn(
        'border-border bg-card scrollbar-styled sticky top-0 max-h-[calc(100cqh_-_var(--filter-bar-h,0rem)_-_2rem)] w-full shrink-0 overflow-y-auto rounded-xl border outline-none',
        // The selected preview supplies the background. Keep its surface stable
        // while that image loads/fades, and animate the glass itself: an opacity
        // wrapper would block its backdrop blur until the wrapper reaches 1.
        settings?.dynamicBackground && GLASS_CLASS,
      )}
    >
      <div className="sticky top-2 z-10 flex h-0 justify-end pr-2">
        <Button
          variant="ghost"
          size="icon-sm"
          className="size-7 bg-black/50 text-white hover:bg-black/70"
          onClick={onClose}
        >
          <X className="size-4" />
        </Button>
      </div>

      <WallpaperThumbnail
        src={wallpaper.thumbnail}
        alt={wallpaper.title}
        containerClassName="rounded-t-xl"
      />

      <div className="p-4">
        <h2 className="text-lg font-semibold">{wallpaper.title}</h2>
        <p className="text-muted-foreground text-sm">by {wallpaper.author}</p>

        <div className="mt-4">{actions}</div>

        <WallpaperMetadata wallpaper={wallpaper} />
        <WallpaperTags tags={wallpaper.tags} />
        {children}
      </div>
    </motion.div>
  )
}
