import { useAtomValue } from '@effect/atom-react'
import { ChevronDown, Shuffle, SunMoon } from 'lucide-react'
import { ErrorMessage } from '@/components/error-message'
import { Button } from '@/components/ui/button'
import { FieldError } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import type { PlaylistEditorReturn } from '@/hooks/use-playlist-editor'
import { parsePlace } from '@/lib/day-night'
import { dataOf, rpcQuery } from '@/lib/rpc'
import { cn, findOptionValue } from '@/lib/utils'
import { PLAYLIST_TIME_UNIT_OPTIONS, type PlaylistItem } from '@wallpaperx/contracts/playlist'
import type { WallpaperKey } from '@wallpaperx/contracts/provider'
import {
  ENGINE_OVERRIDE_FIELDS,
  type Wallpaper,
  type WallpaperOverrides,
} from '@wallpaperx/contracts/wallpaper'
import { engineFieldDefault } from '../wallpaper/details-card/property-settings/global-prop-variants'
import { GlobalProperties } from '../wallpaper/details-card/property-settings/global-properties'
import { DayNightLists } from './day-night-lists'
import { DayNightTimes } from './day-night-times'
import { plainField } from './plain-field'
import { PlaylistOrder, type DesktopTheme } from './playlist-order'
import { WhenMenu, whenLabel } from './when-menu'

interface PlaylistPanelProps {
  editor: PlaylistEditorReturn
  installed: ReadonlyMap<WallpaperKey, Wallpaper>
  theme: DesktopTheme
  /** Shows a wallpaper of the playlist in the grid beside the panel. */
  onPick: (id: WallpaperKey) => void
  pickError: string | null
  setPickError: (message: string | null) => void
}

/** A playlist being edited: its name and settings, and its wallpapers in play order. */
export function PlaylistPanel({
  editor,
  installed,
  theme,
  onPick,
  pickError,
  setPickError,
}: PlaylistPanelProps) {
  const { form, items, lists, split, listError, serverError } = editor
  const settings = useAtomValue(rpcQuery('settings.get'), dataOf)

  // The desktop theme's item stands for all of its wallpapers
  const count = (list: readonly PlaylistItem[]) =>
    list.length + (list.some(({ kind }) => kind === 'theme') ? theme.wallpapers.length - 1 : 0)
  const counts = lists.map(count)
  const total = counts.reduce((sum, one) => sum + one, 0)

  return (
    <section
      aria-label="Playlist"
      className="border-foreground/15 flex h-[calc(100cqh-var(--filter-bar-space)+var(--bottom-bar-space))] flex-col border-l pt-1 pl-4"
    >
      <form.Field name="name">
        {(field) => {
          const hasValidationError = field.state.meta.isTouched && !field.state.meta.isValid
          return (
            <>
              <div className="flex items-center gap-1">
                <Input
                  name={field.name}
                  value={field.state.value}
                  onBlur={field.handleBlur}
                  onChange={(event) => {
                    field.handleChange(event.target.value)
                    editor.clearServerError()
                  }}
                  aria-label="Playlist Name"
                  aria-invalid={hasValidationError || !!serverError}
                  placeholder="My Playlist"
                  className={cn(
                    '-ml-2 h-10 flex-1 px-[7px] text-2xl font-bold tracking-tight text-ellipsis md:text-2xl',
                    plainField,
                  )}
                  autoComplete="off"
                />
                <Button size="sm" variant="ghost" onClick={editor.handleBack}>
                  Cancel
                </Button>
                <Button size="sm" onClick={() => form.handleSubmit()}>
                  {editor.isSaving ? 'Saving...' : 'Save'}
                </Button>
              </div>
              {hasValidationError && <FieldError errors={field.state.meta.errors} />}
              {serverError && <FieldError>{serverError}</FieldError>}
            </>
          )
        }}
      </form.Field>

      <form.Field name="items">
        {(field) => (
          <p
            className={cn(
              'text-muted-foreground text-[13px]',
              field.state.meta.errors.length > 0 && 'text-destructive',
            )}
          >
            {lists.flat().length === 0
              ? 'Select wallpapers to add to your playlist'
              : `${total} wallpaper${total === 1 ? '' : 's'}`}
          </p>
        )}
      </form.Field>

      <div className="mt-2 -ml-2 flex flex-wrap items-center gap-0.5">
        <div className="flex">
          <form.Field name="delay">
            {(field) => (
              <Input
                name={field.name}
                value={field.state.value}
                onBlur={field.handleBlur}
                onChange={(event) =>
                  field.handleChange(Math.max(1, parseInt(event.target.value) || 1))
                }
                aria-label="Rotation Interval"
                className={cn(
                  '[field-sizing:content] h-8 w-auto min-w-6 pr-1 pl-[7px] text-sm',
                  plainField,
                )}
              />
            )}
          </form.Field>
          <form.Field name="timeUnit">
            {(field) => (
              <Select
                name={field.name}
                value={field.state.value}
                onValueChange={(value) => {
                  const unit = findOptionValue(PLAYLIST_TIME_UNIT_OPTIONS, value)
                  if (unit) field.handleChange(unit)
                }}
              >
                <SelectTrigger
                  size="sm"
                  aria-label="Interval unit"
                  className="hover:bg-accent dark:hover:bg-accent/50 gap-1 border-transparent bg-transparent px-1.5 shadow-none dark:bg-transparent"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PLAYLIST_TIME_UNIT_OPTIONS.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </form.Field>
        </div>

        <form.Field name="order">
          {(field) => {
            const shuffled = field.state.value === 'random'
            return (
              <Button
                size="sm"
                variant="ghost"
                aria-pressed={shuffled}
                onClick={() => field.handleChange(shuffled ? 'sequential' : 'random')}
                className="aria-pressed:bg-accent aria-pressed:text-accent-foreground dark:aria-pressed:bg-accent"
              >
                <Shuffle />
                Shuffle
              </Button>
            )
          }}
        </form.Field>

        <form.Field name="overrides">
          {(field) => {
            const overrides = field.state.value
            const isCustom = ENGINE_OVERRIDE_FIELDS.some(
              (option) =>
                overrides?.[option.key] !== undefined &&
                overrides[option.key] !== engineFieldDefault(option, settings),
            )

            const clearOverride = (key: keyof WallpaperOverrides) => {
              const next = { ...overrides }
              delete next[key]
              field.handleChange(next)
            }

            const updateOverride = <K extends keyof WallpaperOverrides>(
              key: K,
              value: WallpaperOverrides[K],
            ) => {
              // Storing a value equal to the effective default is the same as unsetting it
              const option = ENGINE_OVERRIDE_FIELDS.find((candidate) => candidate.key === key)
              if (option && value === engineFieldDefault(option, settings)) {
                clearOverride(key)
                return
              }
              field.handleChange({ ...overrides, [key]: value })
            }

            return (
              <Popover>
                <PopoverTrigger asChild>
                  <Button
                    size="sm"
                    variant="ghost"
                    title={isCustom ? 'Overrides: custom' : 'Overrides: default'}
                    className={cn(isCustom && 'text-primary')}
                  >
                    Overrides
                    <ChevronDown className="opacity-50" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent align="end" sideOffset={4} className="w-80 p-1">
                  <p className="text-muted-foreground px-2 py-1.5 text-xs">
                    Override global settings for this playlist. Unset values use global defaults.
                  </p>
                  <GlobalProperties
                    overrides={overrides}
                    settings={settings}
                    onUpdate={updateOverride}
                    onClear={clearOverride}
                  />
                </PopoverContent>
              </Popover>
            )
          }}
        </form.Field>

        <form.Field name="startWhen">
          {(field) => {
            const when = field.state.value
            return (
              <WhenMenu
                heading="Start when I switch to"
                off="Off"
                themes={theme.all}
                when={when}
                onChange={editor.setStartWhen}
              >
                <Button
                  size="sm"
                  variant="ghost"
                  title={`Auto-start: ${when ? whenLabel(when) : 'Off'}`}
                  className={cn('max-w-full min-w-0 shrink', when && 'text-primary')}
                >
                  <span className="truncate">Auto-start{when && `: ${whenLabel(when)}`}</span>
                  <ChevronDown className="opacity-50" />
                </Button>
              </WhenMenu>
            )
          }}
        </form.Field>

        <form.Field name="split">
          {(field) => (
            <Button
              size="sm"
              variant="ghost"
              title="Two lists that take turns"
              aria-pressed={field.state.value}
              onClick={() => {
                // A place that cannot be read would stop the save with its field out of sight
                if (split && !parsePlace(form.getFieldValue('place')))
                  form.setFieldValue('place', '')
                field.handleChange(!field.state.value)
              }}
              className="aria-pressed:bg-accent aria-pressed:text-accent-foreground dark:aria-pressed:bg-accent"
            >
              <SunMoon />
              Day and night
            </Button>
          )}
        </form.Field>
      </div>
      {split && (
        <>
          <DayNightTimes form={form} />
          <DayNightLists editor={editor} counts={counts} />
          {listError && <FieldError className="mt-2">{listError}</FieldError>}
        </>
      )}

      <ErrorMessage
        message={pickError}
        setMessage={setPickError}
        className="bg-destructive/10 mt-2 mb-0 shrink-0"
      />
      <div className="scrollbar-styled scroll-fade-top mt-3 min-h-0 overflow-y-auto pb-(--bottom-bar-space)">
        <PlaylistOrder
          items={items}
          onItemsChange={editor.setItems}
          onAddTheme={editor.addTheme}
          installed={installed}
          theme={theme}
          onPick={onPick}
        />
      </div>
    </section>
  )
}
