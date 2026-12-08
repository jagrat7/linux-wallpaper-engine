import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { PANEL_FIELD } from './number-field'

/** A name to edit in place: saved when left, put back by Escape or when left empty. */
export function NameField({
  text,
  label,
  onRename,
}: {
  text: string
  label: string
  onRename: (text: string) => void
}) {
  return (
    <Input
      // Shows the name again after an undo, or after an emptied field is left
      key={text}
      defaultValue={text}
      onBlur={(event) => {
        const next = event.target.value.trim()
        if (next && next !== text) onRename(next)
        else event.target.value = text
      }}
      onKeyDown={(event) => {
        // Escape puts the name back before the popover closes and the blur saves it
        if (event.key === 'Escape') event.currentTarget.value = text
        if (event.key === 'Enter') event.currentTarget.blur()
      }}
      aria-label={label}
      // Filled like the side panel's fields, so the name reads as one to edit
      className={cn(PANEL_FIELD, 'h-8 text-xs')}
    />
  )
}
