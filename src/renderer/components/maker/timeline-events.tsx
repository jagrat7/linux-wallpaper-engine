import { useState } from 'react'
import { BellPlus, X } from 'lucide-react'
import type { MakerAnimationEvent } from '@wallpaperx/contracts/maker-animation'
import { IconButton } from '@/components/ui/icon-button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { PANEL_FIELD } from './number-field'

/** The animation's events: named frames a script on the same layer can act on. */
export function TimelineEvents({
  events,
  frame,
  canRun,
  seek,
  onChange,
}: {
  events: readonly MakerAnimationEvent[]
  frame: number
  /** The renderer calls `animationEvent`. */
  canRun: boolean
  seek: (frame: number) => void
  onChange: (events: MakerAnimationEvent[]) => void
}) {
  const [name, setName] = useState('')
  if (!canRun && !events.length) return null
  const add = () => {
    if (!name.trim()) return
    onChange([...events, { name: name.trim(), frame }])
    setName('')
  }
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <span>Events</span>
      {events.map((event, index) => (
        <span
          key={index}
          className="bg-muted/50 flex h-7 items-center gap-1 rounded-md border pl-2"
        >
          <button type="button" onClick={() => seek(event.frame)}>
            {event.name} <span className="text-muted-foreground tabular-nums">{event.frame}</span>
          </button>
          <IconButton
            icon={X}
            aria-label={`Remove event ${event.name} at frame ${event.frame}`}
            onClick={() => onChange(events.filter((_, at) => at !== index))}
          />
        </span>
      ))}
      <Input
        value={name}
        aria-label="New event name"
        placeholder={`Event at frame ${frame}`}
        className={cn(PANEL_FIELD, 'h-7 w-36 text-xs')}
        onChange={(event) => setName(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') add()
        }}
      />
      <IconButton icon={BellPlus} aria-label="Add event" disabled={!name.trim()} onClick={add} />
      <span className="text-muted-foreground">
        {canRun
          ? 'Runs animationEvent in scripts on this layer, in the applied wallpaper.'
          : 'Update the renderer to run events on the desktop.'}
      </span>
    </div>
  )
}
