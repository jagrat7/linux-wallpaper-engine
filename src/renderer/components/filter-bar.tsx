import { useRef, useState, type ReactNode } from 'react'
import { useAtom } from '@effect/atom-react'
import { Search, SlidersHorizontal, X } from 'lucide-react'
import { IconButton } from '@/components/ui/icon-button'
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { pinnedFiltersAtom } from '@/contexts/atoms/search-atoms'
import { ScrollStrip } from '@/components/scroll-strip'
import { cn } from '@/lib/utils'
import type { FilterField, Option, RemoteId } from '@wallpaperx/contracts/remote'
import { FilterList, type FilterMarks } from './filter-list'
import {
  isColorField,
  isLongList,
  isTagField,
  pinId,
  pinnedOptions,
  readTypedTag,
  showsInSearch,
  standaloneLabel,
  startingPins,
  unpinnedPicks,
  type FilterOption,
} from './filter-bar.utils'

interface FilterBarProps {
  /** Whose pins these are: each remote has its own filters, so its own pins. */
  scope: 'installed' | RemoteId
  placeholder: string
  searchQuery: string
  setSearchQuery: (query: string) => void
  fields: FilterField[]
  selected: Record<string, string[]>
  onToggle: (field: FilterField, value: string) => void
  onClear: () => void
  marks?: Record<string, FilterMarks>
  /** How many wallpapers are left, where that is known. */
  count?: number
  /** The page's own buttons, before the search. */
  start?: ReactNode
  sort: ReactNode
  /** The bar is the first thing on the page: hidden, it leaves no gap there. */
  leadsPage?: boolean
}

const focusRing = 'focus-visible:ring-ring focus-visible:ring-1 focus-visible:outline-none'
const group = 'border-border -ml-px flex h-11 min-w-0 items-stretch border-l'
// In a narrow bar the pins and colours move to a row of their own, and in a tiny one so does the sort
const secondRow = '@max-6xl:order-3'

/** Keeps the room the bar takes in `--filter-bar-space`, for what sticks to the page under it. */
function publishHeight(bar: HTMLDivElement) {
  const root = document.documentElement
  const observer = new ResizeObserver(() =>
    root.style.setProperty('--filter-bar-space', `calc(${bar.offsetHeight}px + 2rem)`),
  )
  observer.observe(bar)
  return () => {
    observer.disconnect()
    root.style.removeProperty('--filter-bar-space')
  }
}

/**
 * Search, filters and sort in one bar, floating at the top of the page as it scrolls. Pinned options and colours stay in the bar;
 * the rest open under it when the search is clicked, where each can be pinned. Of those, a picked tag
 * shows in the search, where it can also be typed as `#tag`, and the others only as a number on the Filters button. What doesn't fit scrolls sideways, so
 * the bar stays the same height however much is picked or pinned.
 */
export function FilterBar({
  scope,
  placeholder,
  searchQuery,
  setSearchQuery,
  fields,
  selected,
  onToggle,
  onClear,
  marks,
  count,
  start,
  sort,
  leadsPage = false,
}: FilterBarProps) {
  const barRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const [isOpen, setIsOpen] = useState(false)
  // Kept out of the search until it is picked, so the results stay as they are while it is typed
  const [tagText, setTagText] = useState('')
  const [allPins, setAllPins] = useAtom(pinnedFiltersAtom)

  const pins = allPins[scope] ?? startingPins(fields)
  const pinned = pinnedOptions(fields, pins)
  const offBar = unpinnedPicks(fields, selected, pins)
  const picks = offBar.filter(showsInSearch)
  // Picked, and nowhere on the bar
  const hiddenCount = offBar.length - picks.length
  const colors = fields.filter(isColorField)
  // Long lists last, where each has the panel's full width
  const lists = fields
    .filter((field) => !isColorField(field))
    .toSorted((a, b) => Number(isLongList(a)) - Number(isLongList(b)))
  const isPicked = (field: FilterField, option: Option) =>
    selected[field.key]?.includes(option.value) ?? false
  const typedTag = readTypedTag(searchQuery + tagText, fields)
  // What Enter picks; a # alone names nothing yet
  const nextTag = typedTag?.text.trim() ? typedTag.matches[0] : undefined
  const canClear =
    searchQuery + tagText !== '' || Object.values(selected).some((values) => values.length > 0)

  // While a tag is typed, only the tags it could be
  const shownLists = typedTag
    ? lists.flatMap((field) => {
        const options = typedTag.matches
          .filter((match) => match.field === field)
          .map((match) => match.option)
        return options.length > 0 ? [{ ...field, options }] : []
      })
    : lists

  const pickTag = ({ field, option }: FilterOption, before: string) => {
    if (!isPicked(field, option)) onToggle(field, option.value)
    setTagText('')
    setSearchQuery(before.trimEnd())
    setIsOpen(false)
    inputRef.current?.focus()
  }

  const type = (text: string) => {
    const tag = readTypedTag(text, fields)
    if (tag?.finished) return pickTag(tag.finished, tag.before)
    // The list shows the tags it could be; for plain text the results matter, and the open filters would cover them
    setIsOpen(tag !== undefined)
    setTagText(tag ? `#${tag.text}` : '')
    setSearchQuery(tag ? tag.before : text)
  }

  const togglePin = (id: string) =>
    setAllPins((previous) => {
      const current = previous[scope] ?? startingPins(fields)
      const next = current.includes(id) ? current.filter((pin) => pin !== id) : [...current, id]
      return { ...previous, [scope]: next }
    })

  return (
    <Popover open={isOpen} onOpenChange={setIsOpen}>
      <div
        className={cn(
          'bar-zone [container-type:scroll-state_inline-size] sticky top-4 z-20 my-4 shrink-0',
          leadsPage && 'in-data-[auto-hide~=top]:mb-0 in-data-[auto-hide~=top]:h-0',
        )}
        data-leads-page={leadsPage || undefined}
      >
        <div className="bar-edge -top-4" />
        <PopoverAnchor asChild>
          <div
            ref={(bar) => {
              barRef.current = bar
              return bar ? publishHeight(bar) : undefined
            }}
            className="glass-bar focus-within:border-foreground/40 flex min-w-0 overflow-hidden rounded-xl [--bar-away:calc(-100%-1rem)] @max-6xl:flex-wrap"
          >
            {start && <div className="flex h-11 shrink-0 items-center gap-1.5 pl-3">{start}</div>}
            <div className="flex h-11 min-w-80 flex-auto items-center gap-1.5 pr-1.5 pl-3 @max-6xl:min-w-56 @max-6xl:flex-1">
              <Search className="text-muted-foreground size-4 shrink-0" />
              {picks.length > 0 && (
                <ScrollStrip role="group" aria-label="Picked filters" className="h-full gap-1.5">
                  {picks.map((pick) => (
                    <button
                      key={pinId(pick.field, pick.option)}
                      type="button"
                      onClick={() => onToggle(pick.field, pick.option.value)}
                      aria-label={`Remove ${standaloneLabel(pick)}`}
                      className={cn(
                        'bg-foreground/10 hover:bg-foreground/15 flex h-7 max-w-48 items-center gap-1.5 rounded-md pr-1.5 pl-2.5 text-sm font-medium transition-colors',
                        focusRing,
                      )}
                    >
                      <span className="truncate">
                        {isTagField(pick.field) && '#'}
                        {standaloneLabel(pick)}
                      </span>
                      <X className="text-muted-foreground size-3.5 shrink-0" />
                    </button>
                  ))}
                </ScrollStrip>
              )}
              <input
                ref={inputRef}
                type="text"
                placeholder={
                  fields.some(isTagField)
                    ? `${placeholder.replace('...', '')} or #tag...`
                    : placeholder
                }
                aria-label={placeholder}
                value={searchQuery + tagText}
                onClick={() => setIsOpen(true)}
                onChange={(event) => type(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && typedTag && nextTag)
                    pickTag(nextTag, typedTag.before)
                }}
                className="placeholder:text-muted-foreground h-7 min-w-36 flex-1 bg-transparent px-1 text-sm outline-none @max-6xl:min-w-16"
              />
              {count !== undefined && (
                <span
                  className="text-muted-foreground text-sm tabular-nums"
                  aria-label={`${count} wallpapers`}
                >
                  {count}
                </span>
              )}
              {canClear && (
                <IconButton
                  icon={X}
                  size="sm"
                  className="shrink-0"
                  title="Clear all"
                  aria-label="Clear all"
                  onClick={() => {
                    setSearchQuery('')
                    setTagText('')
                    onClear()
                  }}
                />
              )}
              {lists.length > 0 && (
                <PopoverTrigger asChild>
                  <IconButton
                    icon={SlidersHorizontal}
                    title={hiddenCount > 0 ? `Filters (${hiddenCount} on)` : 'Filters'}
                    aria-label="Filters"
                    className={cn('relative shrink-0', isOpen && 'bg-foreground/10 text-primary')}
                  >
                    {hiddenCount > 0 && (
                      <span className="bg-primary text-primary-foreground absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-md px-1 text-[10px] font-semibold tabular-nums">
                        {hiddenCount}
                      </span>
                    )}
                  </IconButton>
                </PopoverTrigger>
              )}
            </div>

            {pinned.length > 0 && (
              <div
                className={cn(
                  group,
                  secondRow,
                  '@max-6xl:min-w-24 @max-6xl:flex-1',
                  picks.length > 0 && '@6xl:max-w-[30%]',
                )}
              >
                <ScrollStrip role="group" aria-label="Pinned filters" className="gap-0.5 px-2">
                  {pinned.map((pin) => (
                    <button
                      key={pinId(pin.field, pin.option)}
                      type="button"
                      aria-pressed={isPicked(pin.field, pin.option)}
                      onClick={() => onToggle(pin.field, pin.option.value)}
                      className={cn(
                        'hover:bg-foreground/5 h-7 max-w-40 truncate rounded-md px-2.5 text-sm font-medium transition-colors',
                        'aria-pressed:bg-primary aria-pressed:text-primary-foreground',
                        focusRing,
                      )}
                    >
                      {standaloneLabel(pin)}
                    </button>
                  ))}
                </ScrollStrip>
              </div>
            )}

            {colors.map((field) => (
              <div
                key={field.key}
                className={cn(group, secondRow, '@max-6xl:max-w-[calc(100%-6rem)] @6xl:shrink-0')}
              >
                <ScrollStrip role="group" aria-label={field.label} className="px-3">
                  {field.options.map((option) => (
                    <button
                      key={option.value}
                      type="button"
                      title={option.label}
                      aria-label={option.label}
                      aria-pressed={isPicked(field, option)}
                      onClick={() => onToggle(field, option.value)}
                      style={{ backgroundColor: option.swatch }}
                      className={cn(
                        'relative h-6 first:rounded-l-md last:rounded-r-md hover:brightness-125',
                        'aria-pressed:ring-foreground aria-pressed:ring-offset-background aria-pressed:z-10 aria-pressed:rounded-md aria-pressed:ring-2 aria-pressed:ring-offset-2',
                        'focus-visible:ring-ring focus-visible:z-20 focus-visible:ring-2 focus-visible:outline-none',
                        field.options.length > 16 ? 'w-4' : 'w-6',
                      )}
                    />
                  ))}
                </ScrollStrip>
              </div>
            ))}

            <div className={cn(group, 'shrink-0 items-center px-2 @max-6xl:order-1')}>{sort}</div>
            {pinned.length + colors.length > 0 && (
              <div className="border-border order-2 hidden basis-full border-t @max-6xl:block" />
            )}
          </div>
        </PopoverAnchor>
      </div>

      <PopoverContent
        align="start"
        sideOffset={6}
        aria-label="Filters"
        // It closes at once, as the full list would flash by after a typed tag is picked
        // Clicking the search opens this, and typing goes on in the search
        onOpenAutoFocus={(event) => {
          if (document.activeElement === inputRef.current) event.preventDefault()
        }}
        // Typing closes this, and must not move on to the Filters button
        onCloseAutoFocus={(event) => {
          if (document.activeElement === inputRef.current) event.preventDefault()
        }}
        onInteractOutside={(event) => {
          if (event.target instanceof Node && barRef.current?.contains(event.target))
            event.preventDefault()
        }}
        className="scrollbar-styled bg-card grid max-h-(--radix-popover-content-available-height) w-(--radix-popover-trigger-width) grid-cols-[repeat(auto-fit,minmax(8.5rem,1fr))] gap-x-5 gap-y-4 overflow-y-auto rounded-xl px-3 py-4 data-[state=closed]:hidden"
      >
        {shownLists.map((field) => (
          <FilterList
            key={field.key}
            field={field}
            marks={marks?.[field.key]}
            isPicked={(option) => isPicked(field, option)}
            next={nextTag?.option}
            isPinned={(option) => pins.includes(pinId(field, option))}
            onToggle={(option) =>
              typedTag ? pickTag({ field, option }, typedTag.before) : onToggle(field, option.value)
            }
            onTogglePin={(option) => togglePin(pinId(field, option))}
          />
        ))}
      </PopoverContent>
    </Popover>
  )
}
