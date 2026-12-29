import type { CSSProperties } from 'react'
import { PROPERTY_DIVIDERS, type PropertyLook } from '@wallpaperx/contracts/wallpaper'
import { cn, propertyColorToHex } from '@/lib/utils'

const LINE = 'color-mix(in oklab, currentColor 45%, transparent)'
const SPECTRUM =
  'linear-gradient(90deg in oklch longer hue, oklch(0.75 0.15 0), oklch(0.75 0.15 360))'

/** What each kind of divider draws, from the author's color or hue where it takes one. */
const backgrounds = (accent: string) =>
  ({
    fade: { height: 1, background: `linear-gradient(90deg, transparent, ${LINE}, transparent)` },
    groove: { height: 2, background: `linear-gradient(${LINE} 50%, transparent 50%)` },
    dots: {
      height: 4,
      background: `radial-gradient(circle, ${LINE} 1.5px, transparent 2px) 0 0 / 10px 4px`,
    },
    hatch: {
      height: 6,
      background: `repeating-linear-gradient(135deg, ${LINE} 0 1px, transparent 1px 5px)`,
    },
    dashes: {
      height: 2,
      background: `repeating-linear-gradient(90deg, ${LINE} 0 10px, transparent 10px 20px)`,
    },
    spectrum: { height: 2, background: SPECTRUM, backgroundSize: '200% 100%' },
    sweep: {
      height: 2,
      background: `linear-gradient(90deg, transparent, ${accent}, transparent) 0 0 / 200% 100%, linear-gradient(${LINE}, ${LINE})`,
    },
    hue: {
      height: 3,
      background: `repeating-linear-gradient(90deg, ${accent}, color-mix(in oklab, ${accent} 25%, transparent) 40px, ${accent} 80px)`,
    },
  }) satisfies Record<string, CSSProperties>

type Kind = keyof ReturnType<typeof backgrounds>

/** Wallpaper Engine's 22 styles, by what they have in common. */
const kindOf = (style: PropertyLook['divider']): Kind => {
  switch (style) {
    case 'groove':
    case 'dots':
    case 'hatch':
      return style
    case 'flow':
    case 'longhue':
      return 'spectrum'
    case 'ants':
    case 'sonar':
    case 'stream':
      return 'dashes'
    default: {
      const divider = PROPERTY_DIVIDERS.find(({ value }) => value === style)
      const takes = divider && 'takes' in divider ? divider.takes : undefined
      return takes === 'color' ? 'sweep' : takes === 'hue' ? 'hue' : 'fade'
    }
  }
}

const MOVING: readonly Kind[] = ['spectrum', 'dashes', 'sweep', 'hue']

/** A line between settings, in the style its author picked. */
export function PropertyDivider({ divider, color, hue }: PropertyLook) {
  const style = PROPERTY_DIVIDERS.find(({ value }) => value === divider)
  const degrees = (hue ?? (style && 'hue' in style ? style.hue : 0)) * 360
  const kind = kindOf(divider)
  const accent =
    kind === 'hue'
      ? `hsl(${Math.round(degrees)} 70% 60%)`
      : color
        ? propertyColorToHex(color)
        : 'currentColor'
  return (
    <div role="separator" className="text-muted-foreground relative my-3 px-4">
      <div
        className={cn(
          'w-full rounded-full',
          MOVING.includes(kind) && 'motion-safe:animate-[divider-move_6s_linear_infinite]',
        )}
        style={backgrounds(accent)[kind]}
      />
      {divider === 'notch' && (
        <span className="bg-muted-foreground absolute top-1/2 left-1/2 size-1.5 -translate-x-1/2 -translate-y-1/2 rotate-45" />
      )}
    </div>
  )
}
