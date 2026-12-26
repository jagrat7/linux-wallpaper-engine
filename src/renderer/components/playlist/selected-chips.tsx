import { Palette, X } from 'lucide-react'
import { motion, AnimatePresence } from 'framer-motion'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { PlaylistItemRef } from '@/hooks/use-playlist-editor'
import { WhenMenu } from './when-menu'
import type { PlaylistWhen } from '@wallpaperx/contracts/playlist'
import type { WallpaperKey } from '@wallpaperx/contracts/provider'

/** One playlist item as a chip: a wallpaper by its title, or the desktop theme's. */
export interface SelectedChip {
  ref: PlaylistItemRef
  title: string
  /** What it stands for now, such as `everforest · 3`. */
  note?: string
  /** Why it stands for nothing now, such as `Not installed`. */
  missing: string | false
  when?: PlaylistWhen
}

interface SelectedChipsProps {
  items: SelectedChip[]
  /** The desktop's theme by name, when it has one. */
  theme: string | null
  onRemove: (ref: PlaylistItemRef) => void
  onWhenChange: (ref: PlaylistItemRef, when: PlaylistWhen | undefined) => void
  onAddTheme: () => void
  onChipClick: (id: WallpaperKey) => void
}

export function SelectedChips({
  items,
  theme,
  onRemove,
  onWhenChange,
  onAddTheme,
  onChipClick,
}: SelectedChipsProps) {
  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0, height: 0 }}
        animate={{ opacity: 1, height: 'auto' }}
        exit={{ opacity: 0, height: 0 }}
        className="flex flex-wrap gap-1.5"
      >
        {items.map(({ ref, title, note, missing, when }) => (
          <motion.div
            key={ref}
            initial={{ opacity: 0, scale: 0.8 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.8 }}
            onClick={ref === 'theme' ? undefined : () => onChipClick(ref)}
            title={missing ? `${title}: ${missing}` : title}
            className={cn(
              'flex items-center gap-2 rounded-lg border px-3 py-1.5 text-sm transition-colors',
              ref !== 'theme' && 'cursor-pointer',
              missing
                ? 'border-muted-foreground/40 text-muted-foreground hover:bg-muted border-dashed'
                : 'border-primary/20 bg-primary/10 hover:bg-primary/15',
            )}
          >
            {ref === 'theme' && <Palette className="size-3.5" />}
            <span className="max-w-[150px] truncate font-medium">{title}</span>
            {(missing || note) && <span className="text-xs opacity-70">{missing || note}</span>}
            <div className="flex items-center" onClick={(event) => event.stopPropagation()}>
              <WhenMenu
                title={title}
                theme={theme}
                when={when}
                onChange={(next) => onWhenChange(ref, next)}
              />
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`Remove ${title}`}
                className="hover:bg-destructive/20 hover:text-destructive size-5 p-0"
                onClick={() => onRemove(ref)}
              >
                <X className="size-3" />
              </Button>
            </div>
          </motion.div>
        ))}
        {!items.some(({ ref }) => ref === 'theme') && (
          <Button
            variant="outline"
            className="h-auto rounded-lg border-dashed px-3 py-1.5"
            title="Plays the wallpapers of whichever theme your desktop has, and follows it when you switch"
            onClick={onAddTheme}
          >
            <Palette className="size-3.5" />
            Add desktop theme
          </Button>
        )}
      </motion.div>
    </AnimatePresence>
  )
}
