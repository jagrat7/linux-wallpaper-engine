import {
  useImperativeHandle,
  useRef,
  useState,
  type FocusEvent,
  type PointerEvent,
  type ReactNode,
  type Ref,
} from 'react'
import { useAtom } from '@effect/atom-react'
import { Search, SlidersHorizontal, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { IconButton } from '@/components/ui/icon-button'
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { barColorsAtom, pinnedFiltersAtom } from '@/contexts/atoms/search-atoms'
import { ScrollStrip } from '@/components/scroll-strip'
import { cn } from '@/lib/utils'
import type { FilterField, Option, RemoteId } from '@wallpaperx/contracts/remote'
import { BarColors } from './bar-colors'
import { FilterList, type FilterMarks } from './filter-list'
import { QuickFilterLabel } from './quick-filter-label'
import {
  isColorField,
  isLongList,
  isTagField,
  pinId,
  pinnedOptions,
  readTypedTag,
  showsOnBar,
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
  onToggle?: (field: FilterField, value: string) => void
  onClear?: () => void
  marks?: Record<string, FilterMarks>
  /** Whether the user can add colours of their own, which `onToggle` then gets as `#rrggbb`. */
  customColors?: boolean
  /** The page's own buttons, before the search. */
  start?: ReactNode
  sort: ReactNode
  /** The bar is the first thing on the page: hidden, it leaves no gap there. */
  leadsPage?: boolean
  /** The search box. */
  ref?: Ref<HTMLInputElement>
}

const focusRing = 'focus-visible:ring-ring focus-visible:ring-1 focus-visible:outline-none'
const group = 'border-border -ml-px flex h-11 min-w-0 items-stretch border-l'
// When all of it doesn't fit beside the search, the pins and colours move to a row of their own, and in a tiny
// bar so does the sort
const secondRow = 'group-data-[rows=two]/bar:order-3'
// Pins that need more room than this scroll instead of taking a second row
const PINS_ROOM = 320
// Narrower than this, the search, colours and sort alone don't fit
const MIN_ONE_ROW = 640
// How long the pointer may be off the bar and the panel before the panel closes
const HOVER_CLOSE_MS = 1000
// Focusing something in the bar would scroll the page back to where the bar sits when it doesn't float
const inPlace = { preventScroll: true }

/** Lays the bar out in one row, and in two if that leaves too little room for what is in it now. */
function fitRows(bar: HTMLDivElement) {
  const fitsOneRow = () => {
    bar.dataset.rows = 'one'
    const pins = bar.querySelector('[data-pins]')
    const pinsFit = !pins || pins.clientWidth >= Math.min(pins.scrollWidth, PINS_ROOM)
    return pinsFit && bar.scrollWidth <= bar.clientWidth
  }
  if (bar.clientWidth < MIN_ONE_ROW || !fitsOneRow()) bar.dataset.rows = 'two'
}

/**
 * Fits the bar to its width and contents, and keeps the room it takes in `--filter-bar-space`, for what sticks to
 * the page under it. Runs on every render, as each can change the contents.
 */
function layOut(bar: HTMLDivElement) {
  const root = document.documentElement
  let frame = 0
  fitRows(bar)
  const observer = new ResizeObserver(() => {
    root.style.setProperty('--filter-bar-space', `calc(${bar.offsetHeight}px + 2rem)`)
    // Changing the height in here would have the observer call itself
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(() => fitRows(bar))
  })
  observer.observe(bar)
  return () => {
    cancelAnimationFrame(frame)
    observer.disconnect()
    root.style.removeProperty('--filter-bar-space')
  }
}

/** Brings a tag that was just picked, at the start of its row, into sight. */
const scrollToStart = (button: HTMLButtonElement | null) =>
  button?.parentElement?.scrollTo({ left: 0 })

/**
 * Search, filters and sort in one bar, floating at the top of the page as it scrolls. Pinned options and
 * colours stay in the bar; the Filters button opens the rest under it, where each can be pinned. Of those, a
 * picked tag, which can also be typed in the search as `#tag`, joins the pins until it is turned off, and the
 * others show only as a number on the Filters button. What doesn't fit scrolls sideways, so the bar stays the
 * same height however much is picked or pinned.
 */
export function FilterBar({
  scope,
  placeholder,
  searchQuery,
  setSearchQuery,
  fields,
  selected,
  onToggle = () => {},
  onClear = () => {},
  marks,
  customColors = false,
  start,
  sort,
  leadsPage = false,
  ref,
}: FilterBarProps) {
  const barRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  useImperativeHandle(ref, () => inputRef.current!, [])
  const filtersRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const closeTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const [isOpen, setIsOpen] = useState(false)
  // Kept out of the search until it is picked, so the results stay as they are while it is typed
  const [tagText, setTagText] = useState('')
  const [allColorEdits, setAllColorEdits] = useAtom(barColorsAtom)
  const [allPins, setAllPins] = useAtom(pinnedFiltersAtom)

  const pins = allPins[scope] ?? startingPins(fields)
  const pinned = pinnedOptions(fields, pins)
  const offBar = unpinnedPicks(fields, selected, pins)
  const pickedTags = offBar.filter(showsOnBar)
  // Picked, and nowhere on the bar
  const hiddenCount = offBar.length - pickedTags.length
  // Picked tags first, so they are in sight however many pins there are
  const row = [...pickedTags, ...pinned]
  const colorEdits = allColorEdits[scope] ?? { hidden: [], custom: [] }
  const colors = fields.filter(isColorField).map((field) => ({
    field,
    options: [
      ...field.options,
      ...colorEdits.custom.map((hex) => ({ label: hex, value: hex, swatch: hex })),
    ],
  }))
  const isColorShown = (option: Option) => !colorEdits.hidden.includes(option.value)
  // Long lists last, where each has the panel's full width
  const lists = fields
    .filter((field) => !isColorField(field))
    .toSorted((a, b) => Number(isLongList(a)) - Number(isLongList(b)))
  const isPicked = (field: FilterField, option: Option) =>
    selected[field.key]?.includes(option.value) ?? false
  const typedTag = readTypedTag(searchQuery + tagText, fields)
  // What Enter picks; a # alone names nothing yet
  const nextTag = typedTag?.text.trim() ? typedTag.matches[0] : undefined
  const hasFilters = Object.values(selected).some((values) => values.length > 0)

  // While a tag is typed, only the tags it could be
  const shownLists = typedTag
    ? lists.flatMap((field) => {
        const options = typedTag.matches
          .filter((match) => match.field === field)
          .map((match) => match.option)
        return options.length > 0 ? [{ ...field, options }] : []
      })
    : lists

  /** Leaves `before` as the search, ready for more typing. */
  const replaceSearch = (before: string) => {
    setTagText('')
    setSearchQuery(before.trimEnd())
    setIsOpen(false)
    inputRef.current?.focus(inPlace)
  }

  /** Picks a typed tag, and keeps one that was picked already. */
  const pickTag = ({ field, option }: FilterOption, before: string) => {
    if (!isPicked(field, option)) onToggle(field, option.value)
    replaceSearch(before)
  }

  /** The button turns disabled, which would drop the focus out of the open panel. */
  const clearFromPanel = (clear: () => void) => {
    clear()
    panelRef.current?.focus()
  }

  /** Drops a half-typed tag, which filters nothing, once the focus leaves the search and the list. */
  const leaveTag = (event: FocusEvent<HTMLElement>) => {
    const next = event.relatedTarget
    // Leaving the whole window keeps the focus where it was
    if (tagText === '' || document.activeElement === event.target) return
    if (next === inputRef.current || panelRef.current?.contains(next)) return
    setTagText('')
    setIsOpen(false)
  }

  /** Hands the focus back to the Filters button when it is in the panel, which is about to close. */
  const leavePanel = () => {
    if (panelRef.current?.contains(document.activeElement)) filtersRef.current?.focus(inPlace)
  }

  const keepOpen = () => clearTimeout(closeTimer.current)

  /** Closes the panel once the mouse has been off it and the bar for a while, but not while a tag is typed. */
  const closeSoon = (event: PointerEvent) => {
    keepOpen()
    // A lifted finger leaves too, and a held button is a drag of the scrollbar
    if (!isOpen || typedTag || event.pointerType !== 'mouse' || event.buttons !== 0) return
    closeTimer.current = setTimeout(() => {
      leavePanel()
      setIsOpen(false)
    }, HOVER_CLOSE_MS)
  }

  const type = (text: string) => {
    keepOpen()
    const tag = readTypedTag(text, fields)
    if (tag?.finished) return pickTag(tag.finished, tag.before)
    // The list shows the tags it could be; for plain text the results matter, and the open filters would cover them
    setIsOpen(tag !== undefined)
    setTagText(tag ? `#${tag.text}` : '')
    setSearchQuery(tag ? tag.before : text)
  }

  const editColors = (edits: Partial<typeof colorEdits>) =>
    setAllColorEdits((previous) => ({ ...previous, [scope]: { ...colorEdits, ...edits } }))

  /** Hides a colour or shows it again. One the user added is removed, as it is listed nowhere else. */
  const toggleColor = (field: FilterField, option: Option) => {
    const { hidden, custom } = colorEdits
    const without = (values: readonly string[]) => values.filter((value) => value !== option.value)
    // A colour that leaves the bar could not be turned off there
    if (isColorShown(option) && isPicked(field, option)) onToggle(field, option.value)
    if (custom.includes(option.value)) editColors({ custom: without(custom) })
    else editColors({ hidden: isColorShown(option) ? [...hidden, option.value] : without(hidden) })
  }

  const togglePin = (id: string) =>
    setAllPins((previous) => {
      const current = previous[scope] ?? startingPins(fields)
      const next = current.includes(id) ? current.filter((pin) => pin !== id) : [...current, id]
      return { ...previous, [scope]: next }
    })

  return (
    <Popover
      open={isOpen}
      onOpenChange={(open) => {
        keepOpen()
        setIsOpen(open)
        // A half-typed tag filters nothing, so it goes with the list of what it could be
        if (!open) setTagText('')
      }}
    >
      <div
        className={cn(
          'bar-zone [container-type:scroll-state_inline-size] sticky top-4 z-20 my-4 shrink-0',
          leadsPage && 'in-data-[auto-hide~=top]:mb-0 in-data-[auto-hide~=top]:h-0',
        )}
        data-leads-page={leadsPage || undefined}
        onPointerEnter={keepOpen}
        onPointerLeave={closeSoon}
      >
        <div className="bar-edge -top-4" />
        <PopoverAnchor asChild>
          <div
            ref={(bar) => {
              barRef.current = bar
              return bar ? layOut(bar) : undefined
            }}
            className="glass-bar group/bar flex min-w-0 overflow-hidden rounded-xl [--bar-away:calc(-100%-1rem)] [--bar-border:var(--input-border)] focus-within:[--bar-border:var(--ring)] data-[rows=two]:flex-wrap"
          >
            {start && <div className="flex h-11 shrink-0 items-center gap-1.5 pl-3">{start}</div>}
            <div className="flex h-11 min-w-72 flex-auto items-center gap-1.5 pr-1.5 pl-3 group-data-[rows=two]/bar:min-w-56 group-data-[rows=two]/bar:flex-1">
              <Search className="text-muted-foreground size-4 shrink-0" />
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
                onChange={(event) => type(event.target.value)}
                onBlur={leaveTag}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && typedTag && nextTag)
                    pickTag(nextTag, typedTag.before)
                }}
                className="placeholder:text-muted-foreground h-7 min-w-36 flex-1 bg-transparent px-1 text-sm outline-none group-data-[rows=two]/bar:min-w-16"
              />
              {searchQuery + tagText !== '' && (
                <IconButton
                  icon={X}
                  size="sm"
                  className="shrink-0"
                  title="Clear search"
                  aria-label="Clear search"
                  // Keeps the focus in the search, or a half-typed tag would be dropped before the click
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => replaceSearch('')}
                />
              )}
              {lists.length > 0 && (
                <PopoverTrigger ref={filtersRef} asChild>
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

            {row.length > 0 && (
              <div
                className={cn(
                  group,
                  secondRow,
                  'group-data-[rows=two]/bar:min-w-24 group-data-[rows=two]/bar:flex-1',
                )}
              >
                <ScrollStrip
                  data-pins
                  role="group"
                  aria-label="Quick filters"
                  className="gap-0.5 px-2"
                >
                  {row.map((pin) => (
                    <button
                      key={pinId(pin.field, pin.option)}
                      ref={pickedTags.includes(pin) ? scrollToStart : undefined}
                      type="button"
                      title={`${pin.field.label}: ${pin.option.label}`}
                      aria-label={standaloneLabel(pin)}
                      aria-pressed={isPicked(pin.field, pin.option)}
                      onClick={() => onToggle(pin.field, pin.option.value)}
                      className={cn(
                        'hover:bg-foreground/5 flex h-7 max-w-44 items-center gap-1.5 rounded-md px-2.5 text-sm font-medium transition-colors',
                        'aria-pressed:bg-primary aria-pressed:text-primary-foreground',
                        focusRing,
                      )}
                    >
                      <QuickFilterLabel
                        filter={pin}
                        dot={marks?.[pin.field.key]?.dots?.[pin.option.value]}
                      />
                    </button>
                  ))}
                </ScrollStrip>
              </div>
            )}

            {colors.map(({ field, options }) => (
              <div
                key={field.key}
                className={cn(
                  group,
                  secondRow,
                  'group-data-[rows=one]/bar:max-w-lg group-data-[rows=two]/bar:max-w-[calc(100%-6rem)]',
                  // A long strip gives up some room, and scrolls, before the bar takes a second row
                  isLongList(field)
                    ? 'group-data-[rows=one]/bar:min-w-80 group-data-[rows=one]/bar:shrink-[999]'
                    : 'group-data-[rows=one]/bar:shrink-0',
                )}
              >
                <ScrollStrip
                  role="group"
                  aria-label={field.label}
                  className={cn('pr-1 pl-3', isLongList(field) ? 'gap-0.5' : 'gap-1')}
                >
                  {options.filter(isColorShown).map((option) => (
                    <button
                      key={option.value}
                      type="button"
                      title={option.label}
                      aria-label={option.label}
                      aria-pressed={isPicked(field, option)}
                      onClick={() => onToggle(field, option.value)}
                      style={{ backgroundColor: option.swatch }}
                      className={cn(
                        'h-5 rounded-[calc(var(--radius)/2)] outline-offset-2 hover:brightness-125',
                        'aria-pressed:outline-foreground aria-pressed:outline-1',
                        'focus-visible:ring-ring focus-visible:ring-2 focus-visible:outline-none',
                        isLongList(field) ? 'w-3.5' : 'w-5',
                      )}
                    />
                  ))}
                </ScrollStrip>
                <div className="flex shrink-0 items-center pr-2">
                  <BarColors
                    options={options}
                    isShown={isColorShown}
                    onToggle={(option) => toggleColor(field, option)}
                    onAdd={
                      customColors
                        ? (color) => {
                            if (!colorEdits.custom.includes(color))
                              editColors({ custom: [...colorEdits.custom, color] })
                          }
                        : undefined
                    }
                    onOpen={() => setIsOpen(false)}
                  />
                </div>
              </div>
            ))}

            <div
              className={cn(group, 'shrink-0 items-center px-2 group-data-[rows=two]/bar:order-1')}
            >
              {sort}
            </div>
            {row.length + colors.length > 0 && (
              <div className="border-border order-2 hidden basis-full border-t group-data-[rows=two]/bar:block" />
            )}
          </div>
        </PopoverAnchor>
      </div>

      <PopoverContent
        ref={panelRef}
        onBlur={leaveTag}
        onPointerEnter={keepOpen}
        onPointerLeave={closeSoon}
        align="start"
        sideOffset={6}
        aria-label="Filters"
        // It closes at once, as the full list would flash by after a typed tag is picked
        // Typing a tag opens this, and goes on in the search
        onOpenAutoFocus={(event) => {
          if (document.activeElement === inputRef.current) event.preventDefault()
        }}
        onEscapeKeyDown={leavePanel}
        // Whatever closes this has put the focus where it belongs
        onCloseAutoFocus={(event) => event.preventDefault()}
        onInteractOutside={(event) => {
          if (event.target instanceof Node && barRef.current?.contains(event.target))
            event.preventDefault()
        }}
        className="glass-bar bg-background/91 flex max-h-[min(24rem,var(--radix-popover-content-available-height))] w-(--radix-popover-trigger-width) flex-col overflow-hidden rounded-xl p-0 data-[state=closed]:hidden"
      >
        <div className="scrollbar-styled grid min-h-0 grid-cols-[repeat(auto-fit,minmax(8.5rem,1fr))] gap-x-5 gap-y-4 overflow-y-auto px-3 pt-2 pb-4 first:last:pt-4">
          {shownLists.map((field) => (
            <FilterList
              key={field.key}
              field={field}
              marks={marks?.[field.key]}
              isPicked={(option) => isPicked(field, option)}
              next={nextTag?.option}
              isPinned={(option) => pins.includes(pinId(field, option))}
              onToggle={(option) => {
                onToggle(field, option.value)
                if (typedTag) replaceSearch(typedTag.before)
              }}
              onTogglePin={(option) => togglePin(pinId(field, option))}
            />
          ))}
        </div>
        {/* On top but last in the markup, so opening the panel doesn't focus a button that clears */}
        {!typedTag && (
          <div className="order-first flex shrink-0 justify-end gap-1 px-3 pt-2">
            <Button
              variant="ghost"
              size="sm"
              disabled={pins.length === 0}
              onClick={() =>
                clearFromPanel(() => setAllPins((previous) => ({ ...previous, [scope]: [] })))
              }
            >
              Clear pins
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={!hasFilters}
              onClick={() => clearFromPanel(onClear)}
            >
              Clear filters
            </Button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  )
}
