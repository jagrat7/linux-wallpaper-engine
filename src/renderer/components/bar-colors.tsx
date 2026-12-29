import { useState } from 'react'
import { Palette, Plus } from 'lucide-react'
import { ColorControl } from '@/components/settings/controls/color-control'
import { IconButton } from '@/components/ui/icon-button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { isCustomColor, type CustomColor } from '@wallpaperx/contracts/color'
import type { Option } from '@wallpaperx/contracts/remote'

interface BarColorsProps {
  /** Every colour that can be on the bar, with the user's own at the end. */
  options: Option[]
  isShown: (option: Option) => boolean
  onToggle: (option: Option) => void
  /** Left out where only the source's own colours can be searched. */
  onAdd?: (color: CustomColor) => void
  onOpen: () => void
}

/** Thin diagonal lines in `color` over a faint tint of it, for a colour that is not on the bar. */
const hatched = (color = 'transparent') =>
  `repeating-linear-gradient(135deg, ${color} 0 1px, color-mix(in oklch, ${color} 20%, transparent) 1px 5px)`

/** The button after a bar's colours that picks which are there, and adds the user's own. */
export function BarColors({ options, isShown, onToggle, onAdd, onOpen }: BarColorsProps) {
  const [draft, setDraft] = useState('#4f8cff')
  return (
    <Popover onOpenChange={(open) => open && onOpen()}>
      <PopoverTrigger asChild>
        <IconButton
          icon={Palette}
          size="sm"
          title="Edit colours"
          aria-label="Edit colours"
          className="ml-0.5"
        />
      </PopoverTrigger>
      <PopoverContent
        align="end"
        aria-label="Edit colours"
        className="bg-card w-auto rounded-xl p-3"
      >
        <div className="grid grid-cols-7 gap-1.5">
          {options.map((option) => {
            const shown = isShown(option)
            const action = isCustomColor(option.value) ? 'Remove' : shown ? 'Hide' : 'Show'
            return (
              <button
                key={option.value}
                type="button"
                aria-pressed={shown}
                aria-label={option.label}
                title={`${action} ${option.label}`}
                onClick={() => onToggle(option)}
                style={{ background: shown ? option.swatch : hatched(option.swatch) }}
                className="focus-visible:ring-ring size-7 rounded-[calc(var(--radius)/2)] hover:brightness-125 focus-visible:ring-2 focus-visible:outline-none"
              />
            )
          })}
        </div>
        {onAdd && (
          <div className="border-border mt-3 flex items-center gap-2 border-t pt-3">
            <ColorControl value={draft} onChange={setDraft} />
            <span className="text-muted-foreground flex-1 text-sm tabular-nums">{draft}</span>
            <IconButton
              icon={Plus}
              size="sm"
              title="Add colour"
              aria-label="Add colour"
              onClick={() => isCustomColor(draft) && onAdd(draft)}
            />
          </div>
        )}
      </PopoverContent>
    </Popover>
  )
}
