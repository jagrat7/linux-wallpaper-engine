import { Link2 } from 'lucide-react'
import type { MakerBinding, MakerDocument } from '@wallpaperx/contracts/maker'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { IconButton } from '@/components/ui/icon-button'
import { sourceOptions, sourceValue } from '@/lib/maker-media'

const OWN = 'own'

/**
 * What an effect's texture slot shows in place of the picture picked for it: the cover of the music
 * playing, or a picture people choose in the wallpaper's settings.
 */
export function TextureSourceMenu({
  document,
  binding,
  label,
  onChange,
}: {
  document: MakerDocument
  binding: MakerBinding | undefined
  /** The slot's name. */
  label: string
  /** One of `sourceOptions`' values, or none for the slot's own picture. */
  onChange: (value: string | undefined) => void
}) {
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <IconButton
          icon={Link2}
          size="sm"
          pressed={binding !== undefined}
          aria-label={`What ${label} shows`}
          title="Show the album cover or a picture from the settings"
          className="size-6 [&>svg]:size-3.5"
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuRadioGroup
          value={sourceValue(binding) ?? OWN}
          onValueChange={(value) => onChange(value === OWN ? undefined : value)}
        >
          <DropdownMenuRadioItem value={OWN}>Its own picture</DropdownMenuRadioItem>
          {sourceOptions(document).map(({ label: name, value }) => (
            <DropdownMenuRadioItem key={value} value={value}>
              {name}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
