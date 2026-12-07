import { SlidersHorizontal, X } from 'lucide-react'
import type { MakerDocument } from '@wallpaperx/contracts/maker'
import { Button } from '@/components/ui/button'
import { IconButton } from '@/components/ui/icon-button'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import type { MakerChange } from '@/hooks/use-maker-editor'
import { removeUserProperty, renameUserProperty } from '@/lib/maker'
import { cn } from '@/lib/utils'
import { PANEL_FIELD } from './number-field'

/**
 * The settings the finished wallpaper offers, picked from effect rows: rename how each one reads
 * in the wallpaper's settings, or take it out. Shown only once there is one.
 */
export function WallpaperSettingsMenu({
  document,
  change,
}: {
  document: MakerDocument
  change: MakerChange
}) {
  const { properties } = document
  if (properties.length === 0) return null

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          size="sm"
          variant="ghost"
          aria-label={`Wallpaper settings (${properties.length})`}
          title="Settings people can change after applying"
        >
          <SlidersHorizontal className="size-4" />
          Settings
          <span className="bg-muted rounded-full px-1.5 text-[11px] tabular-nums">
            {properties.length}
          </span>
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="w-80 p-0"
        // Focus the panel, not the first name, so a stray key does not rename it
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus()
        }}
      >
        <div className="border-b px-3 py-2">
          <p className="text-sm font-medium">Wallpaper settings</p>
          <p className="text-muted-foreground text-xs">
            Changeable after applying, under these names
          </p>
        </div>
        <ul className="scrollbar-styled max-h-72 space-y-1 overflow-y-auto p-2">
          {properties.map((property) => (
            <li key={property.name} className="flex items-center gap-1">
              <Input
                // Shows the name again after an undo, or after an emptied field is left
                key={property.text}
                defaultValue={property.text}
                onBlur={(event) => {
                  const text = event.target.value.trim()
                  if (text && text !== property.text) {
                    change((current) => renameUserProperty(current, property.name, text))
                  } else {
                    event.target.value = property.text
                  }
                }}
                onKeyDown={(event) => {
                  // Escape puts the name back before the popover closes and the blur saves it
                  if (event.key === 'Escape') event.currentTarget.value = property.text
                  if (event.key === 'Enter') event.currentTarget.blur()
                }}
                aria-label={`Name of ${property.text}`}
                // Filled like the side panel's fields, so the name reads as one to edit
                className={cn(PANEL_FIELD, 'h-8 text-xs')}
              />
              <IconButton
                icon={X}
                size="sm"
                aria-label={`Remove ${property.text} from the wallpaper's settings`}
                title="Remove"
                onClick={() =>
                  change((current) => removeUserProperty(current, property.name), {
                    removed: property.text,
                  })
                }
              />
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  )
}
