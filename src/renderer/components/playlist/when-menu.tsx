import { SunMoon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'
import type { PlaylistWhen } from '@wallpaperx/contracts/playlist'

const SCHEME_LABELS = { dark: 'Dark themes', light: 'Light themes' } as const

const whenLabel = (when: PlaylistWhen) =>
  when.themes?.join(', ') ?? (when.scheme && SCHEME_LABELS[when.scheme])

interface WhenMenuProps {
  title: string
  theme: string | null
  when: PlaylistWhen | undefined
  onChange: (when: PlaylistWhen | undefined) => void
}

/** Which desktop themes an item plays with. Shows them on the chip once it is not every one. */
export function WhenMenu({ title, theme, when, onChange }: WhenMenuProps) {
  const chosen: readonly string[] = when?.themes ?? []
  const names = [...new Set([...(theme ? [theme] : []), ...chosen])]

  const toggleTheme = (name: string) => {
    const [first, ...rest] = chosen.includes(name)
      ? chosen.filter((other) => other !== name)
      : [...chosen, name]
    onChange(first === undefined ? undefined : { themes: [first, ...rest] })
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={`When ${title} plays`}
          title="When it plays"
          className={cn('h-5 gap-1 px-1 text-xs font-normal', when ? 'w-auto' : 'w-5')}
        >
          <SunMoon className="size-3.5" />
          {when && whenLabel(when)}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-52">
        <DropdownMenuLabel>Plays with</DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={when ? (when.scheme ?? '') : 'every'}
          onValueChange={(value) =>
            onChange(value === 'dark' || value === 'light' ? { scheme: value } : undefined)
          }
        >
          <DropdownMenuRadioItem value="every">Every theme</DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="dark">{SCHEME_LABELS.dark}</DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="light">{SCHEME_LABELS.light}</DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
        {names.length > 0 && (
          <>
            <DropdownMenuSeparator />
            {names.map((name) => (
              <DropdownMenuCheckboxItem
                key={name}
                checked={chosen.includes(name)}
                onCheckedChange={() => toggleTheme(name)}
              >
                Only {name}
              </DropdownMenuCheckboxItem>
            ))}
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
