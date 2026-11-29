import { X } from 'lucide-react'
import { motion, AnimatePresence } from 'framer-motion'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { WallpaperKey } from '../../../shared/contracts/provider'

/** One playlist item as a chip: its wallpaper's title, or its id when it is not installed. */
export interface SelectedChip {
  id: WallpaperKey
  title: string
  installed: boolean
}

interface SelectedChipsProps {
  items: SelectedChip[]
  onRemove: (id: WallpaperKey) => void
  onChipClick: (id: WallpaperKey) => void
}

export function SelectedChips({ items, onRemove, onChipClick }: SelectedChipsProps) {
  if (items.length === 0) return null

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0, height: 0 }}
        animate={{ opacity: 1, height: 'auto' }}
        exit={{ opacity: 0, height: 0 }}
        className="flex flex-wrap gap-1.5"
      >
        {items.map((item) => (
          <motion.div
            key={item.id}
            initial={{ opacity: 0, scale: 0.8 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.8 }}
            onClick={() => onChipClick(item.id)}
            title={item.installed ? item.title : `${item.title} is not installed`}
            className={cn(
              'flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-1.5 text-sm transition-colors',
              item.installed
                ? 'border-primary/20 bg-primary/10 hover:bg-primary/15'
                : 'border-muted-foreground/40 text-muted-foreground hover:bg-muted border-dashed',
            )}
          >
            <span className="max-w-[150px] truncate font-medium">{item.title}</span>
            {!item.installed && <span className="text-xs">Not installed</span>}
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={`Remove ${item.title}`}
              className="hover:bg-destructive/20 hover:text-destructive size-5 p-0"
              onClick={(e) => {
                e.stopPropagation()
                onRemove(item.id)
              }}
            >
              <X className="size-3" />
            </Button>
          </motion.div>
        ))}
      </motion.div>
    </AnimatePresence>
  )
}
