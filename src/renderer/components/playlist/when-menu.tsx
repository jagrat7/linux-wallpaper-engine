import type { ReactNode } from 'react'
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
import type { PlaylistWhen } from '@wallpaperx/contracts/playlist'

const SCHEME_LABELS = { dark: 'Dark themes', light: 'Light themes' } as const

/** The desktop themes `when` names, such as `Dark themes` or `everforest, nord`. */
export const whenLabel = ({ themes, scheme }: PlaylistWhen): string =>
  themes?.join(', ') ?? (scheme ? SCHEME_LABELS[scheme] : 'Every theme')

interface WhenMenuProps {
  /** What happens with the themes chosen, such as `Plays with`. */
  heading: string
  /** The choice of no theme at all, which leaves `when` out. Without it, leaving `when` out is every theme. */
  off?: string
  /** The desktop's themes, by name. */
  themes: string[]
  when: PlaylistWhen | undefined
  onChange: (when: PlaylistWhen | undefined) => void
  /** The button that opens it. */
  children: ReactNode
}

/** Picks desktop themes: every one, the dark or light ones, or some by name. */
export function WhenMenu({ heading, off, themes, when, onChange, children }: WhenMenuProps) {
  const chosen: readonly string[] = when?.themes ?? []
  const names = [...new Set([...themes, ...chosen])].toSorted()
  const everyTheme = off ? {} : undefined
  const noTheme = when ? undefined : off && 'off'

  const toggleTheme = (name: string) => {
    const [first, ...rest] = chosen.includes(name)
      ? chosen.filter((other) => other !== name)
      : [...chosen, name]
    onChange(first === undefined ? undefined : { themes: [first, ...rest] })
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-52">
        <DropdownMenuLabel>{heading}</DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={noTheme ?? (when?.themes ? '' : (when?.scheme ?? 'every'))}
          onValueChange={(value) => {
            if (value === 'dark' || value === 'light') onChange({ scheme: value })
            else onChange(value === 'every' ? everyTheme : undefined)
          }}
        >
          {off && <DropdownMenuRadioItem value="off">{off}</DropdownMenuRadioItem>}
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
                onSelect={(event) => event.preventDefault()}
              >
                {name}
              </DropdownMenuCheckboxItem>
            ))}
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
