import type { ReactNode } from 'react'
import { AppWindow, Clapperboard, Contrast, Globe, Image, Layers } from 'lucide-react'
import { cn, findOptionValue } from '@/lib/utils'
import { FILTER_TYPE_OPTIONS, type WallpaperType } from '@wallpaperx/contracts/wallpaper'
import { isTagField, screenShape, standaloneLabel, type FilterOption } from './filter-bar.utils'

const typeIcons: Record<WallpaperType, ReactNode> = {
  scene: <Layers />,
  video: <Clapperboard />,
  web: <Globe />,
  application: <AppWindow />,
  image: <Image />,
}

function filterIcon({ field, option }: FilterOption): ReactNode {
  if (field.key === 'tone') return <Contrast />
  const type = field.key === 'type' && findOptionValue(FILTER_TYPE_OPTIONS, option.value)
  return type && type !== 'all' ? typeIcons[type] : null
}

interface QuickFilterLabelProps {
  filter: FilterOption
  /** A background class for a dot before the name, as in the filter list. */
  dot?: string
}

/** An option's name on the bar, drawn so its filter shows: a # for a tag, a screen for a size, a box for a rating. */
export function QuickFilterLabel({ filter, dot }: QuickFilterLabelProps) {
  const { field, option } = filter
  const label = <span className="truncate">{standaloneLabel(filter)}</span>

  if (isTagField(field))
    return (
      <>
        <span aria-hidden className="-mr-1 opacity-60">
          #
        </span>
        {label}
      </>
    )

  if (field.key === 'ageRating')
    return (
      <span className="rounded-[calc(var(--radius)/2)] border border-current px-1 text-xs leading-4 font-semibold">
        {option.label}
      </span>
    )

  if (field.key === 'resolution' || field.key === 'ratio')
    return (
      <>
        <span
          aria-hidden
          style={screenShape(option.value)}
          className="shrink-0 rounded-[1px] border border-current opacity-60"
        />
        <span className="truncate tabular-nums">{standaloneLabel(filter)}</span>
      </>
    )

  const icon = filterIcon(filter)
  return (
    <>
      {icon && <span className="shrink-0 opacity-60 [&>svg]:size-3.5">{icon}</span>}
      {dot && <span className={cn('size-2 shrink-0 rounded-full', dot)} />}
      {label}
    </>
  )
}
