import type { ReactNode } from 'react'
import {
  CircleCheck,
  Contrast,
  Hash,
  Monitor,
  Pin,
  Proportions,
  Shapes,
  ShieldAlert,
} from 'lucide-react'
import { IconButton } from '@/components/ui/icon-button'
import { cn } from '@/lib/utils'
import { isLongList } from './filter-bar.utils'
import type { FilterField, Option } from '@wallpaperx/contracts/remote'

/** Extra marks beside a filter's options, by option value. */
export interface FilterMarks {
  /** How many wallpapers each option would show. */
  counts?: Record<string, number>
  /** A background class for a dot before each option. */
  dots?: Record<string, string>
}

// By filter key; a filter without one shows only its name
const headingIcons: Partial<Record<string, ReactNode>> = {
  tags: <Hash />,
  category: <Hash />,
  type: <Shapes />,
  resolution: <Monitor />,
  ratio: <Proportions />,
  compatibility: <CircleCheck />,
  ageRating: <ShieldAlert />,
  tone: <Contrast />,
}

const LIST_ROWS = 5
// Longer names than this need two of the panel's columns
const MAX_NAME_LENGTH = 18
// A long list's columns stop at this width and cut the few names that are longer, or one would leave room for
// a column or two
const MAX_COLUMN_LENGTH = 22

interface FilterListProps {
  field: FilterField
  marks?: FilterMarks
  isPicked: (option: Option) => boolean
  isPinned: (option: Option) => boolean
  /** The option Enter picks. */
  next?: Option
  onToggle: (option: Option) => void
  onTogglePin: (option: Option) => void
}

/** One filter's options, in columns, each with a pin that puts it on the bar. */
export function FilterList({
  field,
  marks,
  isPicked,
  isPinned,
  next,
  onToggle,
  onTogglePin,
}: FilterListProps) {
  const longestName = Math.max(...field.options.map((option) => option.label.length))
  const isLong = isLongList(field)
  const columns = Math.ceil(field.options.length / LIST_ROWS)
  const span = longestName > MAX_NAME_LENGTH ? columns * 2 : columns
  return (
    <div
      role="group"
      aria-label={field.label}
      style={{ gridColumn: isLong ? '1 / -1' : `span ${span}` }}
    >
      <h3 className="text-muted-foreground mb-1.5 flex items-center gap-1.5 px-2.5 text-xs [&>svg]:size-3.5">
        {headingIcons[field.key]}
        {field.label}
      </h3>
      <div
        className={cn('gap-x-2', !isLong && 'grid grid-flow-col')}
        style={
          isLong
            ? { columnWidth: `${Math.min(longestName, MAX_COLUMN_LENGTH) + 6}ch` }
            : {
                gridTemplateRows: `repeat(${Math.ceil(field.options.length / columns)}, auto)`,
                gridAutoColumns: 'minmax(0, 1fr)',
              }
        }
      >
        {field.options.map((option) => {
          const pinned = isPinned(option)
          const picked = isPicked(option)
          return (
            <div
              key={option.value}
              className={cn(
                'group/option hover:bg-foreground/5 flex h-8 break-inside-avoid items-center rounded-md pr-0.5 transition-colors',
                option === next && 'bg-foreground/5',
                picked && 'bg-foreground/10',
              )}
            >
              <button
                type="button"
                aria-pressed={picked}
                onClick={() => onToggle(option)}
                className={cn(
                  'flex h-full min-w-0 flex-1 items-center gap-2 rounded-md pl-2.5 text-left text-sm',
                  picked && 'font-semibold',
                  'focus-visible:ring-ring focus-visible:ring-1 focus-visible:outline-none',
                )}
              >
                {marks?.dots?.[option.value] && (
                  <span className={cn('size-2 shrink-0 rounded-full', marks.dots[option.value])} />
                )}
                <span className="truncate" title={option.label}>
                  {option.label}
                </span>
                {marks?.counts && (
                  <span
                    className={cn(
                      'ml-auto pl-2 text-xs tabular-nums',
                      !picked && 'text-muted-foreground group-hover/option:text-foreground',
                    )}
                  >
                    {marks.counts[option.value] ?? 0}
                  </span>
                )}
              </button>
              <IconButton
                icon={Pin}
                size="sm"
                pressed={pinned}
                title={pinned ? 'Unpin from the bar' : 'Pin to the bar'}
                aria-label={`${pinned ? 'Unpin' : 'Pin'} ${option.label}`}
                onClick={() => onTogglePin(option)}
                className={cn(
                  '[&>svg]:size-3.5',
                  pinned
                    ? '[&>svg]:fill-current'
                    : 'opacity-0 group-hover/option:opacity-100 focus-visible:opacity-100',
                )}
              />
            </div>
          )
        })}
      </div>
    </div>
  )
}
