import { Moon, Sun } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { PlaylistEditorReturn } from '@/hooks/use-playlist-editor'

const LISTS = [
  { half: 'day', label: 'Day', icon: Sun },
  { half: 'night', label: 'Night', icon: Moon },
] as const

/** Picks the list shown, which the grid fills. `counts` is how many wallpapers each has. */
export function DayNightLists({
  editor: { half, setHalf },
  counts,
}: {
  editor: Pick<PlaylistEditorReturn, 'half' | 'setHalf'>
  counts: number[]
}) {
  return (
    <div role="group" aria-label="List to fill" className="mt-2 grid grid-cols-2 gap-1">
      {LISTS.map(({ half: value, label, icon: Icon }, index) => (
        <Button
          key={value}
          size="sm"
          variant={half === value ? 'secondary' : 'ghost'}
          aria-pressed={half === value}
          onClick={() => setHalf(value)}
        >
          <Icon />
          {label}
          <span className="text-muted-foreground tabular-nums">{counts[index]}</span>
        </Button>
      ))}
    </div>
  )
}
