import { ChevronDown, Clock } from 'lucide-react'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { FieldLabel, FieldError } from '@/components/ui/field'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import {
  PLAYLIST_ORDER_OPTIONS,
  PLAYLIST_TIME_UNIT_OPTIONS,
  type PlaylistWhen,
} from '@wallpaperx/contracts/playlist'
import { ENGINE_OVERRIDE_FIELDS, type WallpaperOverrides } from '@wallpaperx/contracts/wallpaper'
import { GlobalProperties } from '../wallpaper/details-card/property-settings/global-properties'
import { engineFieldDefault } from '../wallpaper/details-card/property-settings/global-prop-variants'
import { useAtomValue } from '@effect/atom-react'
import { dataOf, rpcQuery } from '@/lib/rpc'
import { cn, findOptionValue } from '@/lib/utils'
import { useGlass } from '@/hooks/use-glass'
import type { PlaylistEditorReturn } from '@/hooks/use-playlist-editor'
import { WhenMenu, whenLabel } from './when-menu'

interface PlaylistSettingsBarProps {
  form: PlaylistEditorReturn['form']
  selectedCount: number
  /** The desktop's themes, by name. */
  themes: string[]
  onStartWhenChange: (when: PlaylistWhen | undefined) => void
  serverError: string | null
  onClearServerError: () => void
}

// Matches SelectTrigger so popover fields sit flush with adjacent selects
const selectTriggerClassName =
  "border-input focus-visible:border-ring focus-visible:ring-ring/50 dark:bg-input/30 dark:hover:bg-input/50 flex h-9 items-center justify-between gap-2 rounded-md border bg-transparent px-3 py-2 text-sm whitespace-nowrap shadow-xs transition-[color,box-shadow] outline-none focus-visible:ring-[3px] disabled:cursor-not-allowed disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4"

export function PlaylistSettingsBar({
  form,
  selectedCount,
  themes,
  onStartWhenChange,
  serverError,
  onClearServerError,
}: PlaylistSettingsBarProps) {
  // Global settings supply the fallback values shown for unset overrides
  const settings = useAtomValue(rpcQuery('settings.get'), dataOf)
  const glass = useGlass()

  return (
    <div
      className={cn(
        'border-border bg-card flex flex-wrap items-start gap-x-6 gap-y-4 rounded-xl border p-5',
        glass,
      )}
    >
      {/* Name */}
      <form.Field name="name">
        {(field) => {
          const hasValidationError = field.state.meta.isTouched && !field.state.meta.isValid
          const hasError = hasValidationError || !!serverError
          return (
            <div className="min-w-48 flex-1 space-y-2">
              <FieldLabel htmlFor={field.name}>Playlist Name</FieldLabel>
              <Input
                id={field.name}
                name={field.name}
                value={field.state.value}
                onBlur={field.handleBlur}
                onChange={(e) => {
                  field.handleChange(e.target.value)
                  onClearServerError()
                }}
                aria-invalid={hasError}
                placeholder="My Playlist"
                className="h-9 max-w-md"
                autoComplete="off"
              />
              {hasValidationError && <FieldError errors={field.state.meta.errors} />}
              {serverError && <FieldError>{serverError}</FieldError>}
            </div>
          )
        }}
      </form.Field>

      {/* Rotation interval: delay value + time unit */}
      <div className="space-y-1.5">
        <FieldLabel>Rotation Interval</FieldLabel>
        <div className="flex items-start gap-1.5">
          <form.Field name="delay">
            {(field) => {
              const isInvalid = field.state.meta.isTouched && !field.state.meta.isValid
              return (
                <div className="flex min-w-0 flex-col gap-1.5">
                  <Input
                    id={field.name}
                    name={field.name}
                    value={field.state.value}
                    onBlur={field.handleBlur}
                    onChange={(e) => field.handleChange(parseInt(e.target.value) || 1)}
                    aria-invalid={isInvalid}
                    className="scrollbar-styled h-9 w-16"
                  />
                  {isInvalid && <FieldError errors={field.state.meta.errors} />}
                </div>
              )
            }}
          </form.Field>
          <form.Field name="timeUnit">
            {(field) => (
              <Select
                name={field.name}
                value={field.state.value}
                onValueChange={(v) => {
                  const unit = findOptionValue(PLAYLIST_TIME_UNIT_OPTIONS, v)
                  if (unit) field.handleChange(unit)
                }}
              >
                <SelectTrigger className="h-9 w-20">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="w-20">
                  {PLAYLIST_TIME_UNIT_OPTIONS.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </form.Field>
        </div>
      </div>

      {/* Order */}
      <form.Field name="order">
        {(field) => {
          const isInvalid = field.state.meta.isTouched && !field.state.meta.isValid
          return (
            <div className="space-y-1.5">
              <FieldLabel htmlFor={field.name}>Order</FieldLabel>
              <Select
                name={field.name}
                value={field.state.value}
                onValueChange={(v) => {
                  const order = findOptionValue(PLAYLIST_ORDER_OPTIONS, v)
                  if (order) field.handleChange(order)
                }}
              >
                <SelectTrigger id={field.name} className="h-9 w-30" aria-invalid={isInvalid}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PLAYLIST_ORDER_OPTIONS.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {isInvalid && <FieldError errors={field.state.meta.errors} />}
            </div>
          )
        }}
      </form.Field>

      {/* Which desktop themes start it by themselves */}
      <form.Field name="startWhen">
        {(field) => (
          <div className="space-y-1.5">
            <FieldLabel htmlFor={field.name}>Auto-start</FieldLabel>
            <WhenMenu
              heading="Start when I switch to"
              off="Off"
              themes={themes}
              when={field.state.value}
              onChange={onStartWhenChange}
            >
              <button
                id={field.name}
                type="button"
                className={cn(
                  selectTriggerClassName,
                  'w-36',
                  !field.state.value && 'text-muted-foreground',
                )}
              >
                <span className="truncate">
                  {field.state.value ? whenLabel(field.state.value) : 'Off'}
                </span>
                <ChevronDown className="size-4 opacity-50" />
              </button>
            </WhenMenu>
          </div>
        )}
      </form.Field>

      {/* Engine setting overrides for the whole playlist */}
      <form.Field name="overrides">
        {(field) => {
          const overrides = field.state.value
          const activeCount = ENGINE_OVERRIDE_FIELDS.filter(
            (f) =>
              overrides?.[f.key] !== undefined &&
              overrides[f.key] !== engineFieldDefault(f, settings),
          ).length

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
            const f = ENGINE_OVERRIDE_FIELDS.find((o) => o.key === key)
            if (f && value === engineFieldDefault(f, settings)) {
              clearOverride(key)
              return
            }
            field.handleChange({ ...overrides, [key]: value })
          }

          return (
            <div className="space-y-1.5">
              <FieldLabel>Overrides</FieldLabel>
              <Popover>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    className={cn(
                      selectTriggerClassName,
                      'w-30',
                      activeCount === 0 && 'text-muted-foreground',
                    )}
                  >
                    <span className="truncate">{activeCount > 0 ? 'Custom' : 'Default'}</span>
                    <ChevronDown className="size-4 opacity-50" />
                  </button>
                </PopoverTrigger>
                <PopoverContent align="start" sideOffset={4} className="w-80 p-1">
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
            </div>
          )
        }}
      </form.Field>

      {/* Selected count badge */}
      <form.Field name="items">
        {(field) => {
          const isInvalid = field.state.meta.isTouched && !field.state.meta.isValid
          return (
            <div className="space-y-1.5">
              <FieldLabel>Selected</FieldLabel>
              <div
                className={cn(
                  'bg-secondary/20 text-muted-foreground flex h-9 items-center gap-2 rounded-md border border-transparent px-3 text-sm',
                  isInvalid && 'bg-destructive/20 text-destructive',
                )}
              >
                <Clock className="size-4" />
                <span className="font-medium">{selectedCount} wallpapers</span>
              </div>
            </div>
          )
        }}
      </form.Field>
    </div>
  )
}
