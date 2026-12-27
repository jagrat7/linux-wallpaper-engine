import { useAtomValue } from '@effect/atom-react'
import { ChevronDown, Shuffle } from 'lucide-react'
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
import { useGlass } from '@/hooks/use-glass'
import type { PlaylistEditorReturn } from '@/hooks/use-playlist-editor'
import { dataOf, rpcQuery } from '@/lib/rpc'
import { cn, findOptionValue } from '@/lib/utils'
import { PLAYLIST_TIME_UNIT_OPTIONS } from '@wallpaperx/contracts/playlist'
import type { WallpaperKey } from '@wallpaperx/contracts/provider'
import {
  ENGINE_OVERRIDE_FIELDS,
  type Wallpaper,
  type WallpaperOverrides,
} from '@wallpaperx/contracts/wallpaper'
import { engineFieldDefault } from '../wallpaper/details-card/property-settings/global-prop-variants'
import { GlobalProperties } from '../wallpaper/details-card/property-settings/global-properties'
import { PlaylistOrder } from './playlist-order'

interface PlaylistPanelProps {
  editor: PlaylistEditorReturn
  installed: ReadonlyMap<WallpaperKey, Wallpaper>
  /** Shows a wallpaper of the playlist in the grid beside the panel. */
  onPick: (id: WallpaperKey) => void
  pickError: string | null
  setPickError: (message: string | null) => void
}

const outlined = 'border-border dark:border-border'

/** A playlist being edited: its name and settings, and its wallpapers in play order. */
export function PlaylistPanel({
  editor,
  installed,
  onPick,
  pickError,
  setPickError,
}: PlaylistPanelProps) {
  const { form, selectedIds, serverError } = editor
  const settings = useAtomValue(rpcQuery('settings.get'), dataOf)
  const glass = useGlass()

  return (
    <section
      aria-label="Playlist"
      className={cn(
        'border-border bg-card flex max-h-[calc(100cqh-var(--filter-bar-space))] flex-col gap-2.5 rounded-xl border p-3',
        glass,
      )}
    >
      <form.Field name="name">
        {(field) => {
          const hasValidationError = field.state.meta.isTouched && !field.state.meta.isValid
          return (
            <>
              <div className="flex gap-1.5">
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
                  className={cn('h-8 flex-1 font-semibold', outlined)}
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

      <div className="flex gap-1.5">
        <div className="flex">
          <form.Field name="delay">
            {(field) => (
              <Input
                name={field.name}
                value={field.state.value}
                onBlur={field.handleBlur}
                onChange={(event) => field.handleChange(parseInt(event.target.value) || 1)}
                aria-label="Rotation Interval"
                className={cn('h-8 w-10 rounded-r-none border-r-0 pr-0 pl-2.5', outlined)}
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
                  className={cn(
                    'text-muted-foreground gap-1 rounded-l-none border-l-0 px-1.5',
                    outlined,
                  )}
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
                variant="outline"
                aria-pressed={shuffled}
                onClick={() => field.handleChange(shuffled ? 'sequential' : 'random')}
                className={cn(
                  'text-muted-foreground aria-pressed:bg-accent aria-pressed:text-accent-foreground dark:aria-pressed:bg-accent',
                  outlined,
                )}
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
                    variant="outline"
                    title={isCustom ? 'Overrides: custom' : 'Overrides: default'}
                    className={cn(
                      'min-w-0 flex-1 justify-between px-2.5',
                      outlined,
                      isCustom ? 'text-primary' : 'text-muted-foreground',
                    )}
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
      </div>

      <form.Field name="wallpapers">
        {(field) => (
          <p
            className={cn(
              'text-muted-foreground text-[13px]',
              field.state.meta.errors.length > 0 && 'text-destructive',
            )}
          >
            {selectedIds.length === 0
              ? 'Select wallpapers to add to your playlist'
              : `${selectedIds.length} wallpaper${selectedIds.length === 1 ? '' : 's'}`}
          </p>
        )}
      </form.Field>
      <ErrorMessage
        message={pickError}
        setMessage={setPickError}
        className="bg-destructive/10 mb-0 shrink-0"
      />
      <div className="scrollbar-styled min-h-0 overflow-y-auto empty:hidden">
        {selectedIds.length > 0 && (
          <PlaylistOrder
            items={selectedIds}
            onItemsChange={editor.setItems}
            installed={installed}
            onPick={onPick}
          />
        )}
      </div>
    </section>
  )
}
