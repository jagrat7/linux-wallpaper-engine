import { Moon, Sun } from 'lucide-react'
import { DAY_NIGHT_SOURCE_OPTIONS, type PlaylistHalf } from '@wallpaperx/contracts/playlist'
import { Button } from '@/components/ui/button'
import { FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { useGlass } from '@/hooks/use-glass'
import type { PlaylistEditorReturn } from '@/hooks/use-playlist-editor'
import { clockToMinutes, minutesToClock, parsePlace } from '@/lib/day-night'
import { cn, findOptionValue } from '@/lib/utils'
import { DayNightPlace } from './day-night-place'

const HALVES = [
  { half: 'day', label: 'Day', icon: Sun },
  { half: 'night', label: 'Night', icon: Moon },
] as const

/** Splits the playlist into a day and a night list, says when they change, and picks the one being filled. */
export function DayNightSettings({
  editor,
}: {
  editor: Pick<PlaylistEditorReturn, 'form' | 'split' | 'half' | 'setHalf' | 'counts' | 'listError'>
}) {
  const { form, split, half, setHalf, counts, listError } = editor
  const glass = useGlass()
  const id = 'day-night'
  // A place that cannot be read would stop the save with its field out of sight
  const dropBadPlace = () => {
    if (!parsePlace(form.getFieldValue('place'))) form.setFieldValue('place', '')
  }

  return (
    <section
      aria-label="Day and night"
      className={cn(
        'border-border bg-card flex flex-wrap items-start gap-x-6 gap-y-4 rounded-xl border px-5 py-4',
        glass,
      )}
    >
      <form.Field name="split">
        {(field) => (
          <div className="flex min-h-9 items-center gap-3">
            <Switch
              id={id}
              checked={field.state.value}
              onCheckedChange={(checked) => {
                if (!checked) dropBadPlace()
                field.handleChange(checked)
              }}
            />
            <div>
              <FieldLabel htmlFor={id}>Day and night</FieldLabel>
              <p className="text-muted-foreground text-xs">Two lists that take turns</p>
            </div>
          </div>
        )}
      </form.Field>

      {split && (
        <>
          <form.Field name="dayNight">
            {(field) => {
              const { source, sunrise, sunset } = field.state.value
              const change = (next: Partial<typeof field.state.value>) =>
                field.handleChange({ ...field.state.value, ...next })
              return (
                <>
                  <div className="space-y-1.5">
                    <FieldLabel htmlFor="day-night-source">Change at</FieldLabel>
                    <Select
                      value={source}
                      onValueChange={(value) => {
                        const next = findOptionValue(DAY_NIGHT_SOURCE_OPTIONS, value)
                        if (next !== 'sun') dropBadPlace()
                        if (next) change({ source: next })
                      }}
                    >
                      <SelectTrigger id="day-night-source" className="h-9 w-48">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {DAY_NIGHT_SOURCE_OPTIONS.map(({ value, label }) => (
                          <SelectItem key={value} value={value}>
                            {label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  {source === 'times' &&
                    (
                      [
                        ['Day starts', 'sunrise', sunrise],
                        ['Night starts', 'sunset', sunset],
                      ] as const
                    ).map(([label, key, minutes]) => (
                      <div key={key} className="space-y-1.5">
                        <FieldLabel htmlFor={`day-night-${key}`}>{label}</FieldLabel>
                        <Input
                          id={`day-night-${key}`}
                          type="time"
                          className="h-9 w-32"
                          value={minutesToClock(minutes)}
                          onChange={(event) => {
                            const next = clockToMinutes(event.target.value)
                            if (next !== null) change({ [key]: next })
                          }}
                        />
                      </div>
                    ))}
                  {source === 'sun' && (
                    <form.Field name="place">
                      {(place) => (
                        <DayNightPlace
                          value={place.state.value}
                          fallback={`${minutesToClock(sunrise)} and ${minutesToClock(sunset)}.`}
                          onChange={place.handleChange}
                          error={
                            place.state.meta.isTouched && !place.state.meta.isValid
                              ? place.state.meta.errors
                              : undefined
                          }
                        />
                      )}
                    </form.Field>
                  )}
                  {source === 'theme' && (
                    <p className="text-muted-foreground max-w-60 self-center text-xs">
                      Day plays while your desktop uses a light theme, Night while it uses a dark
                      one.
                    </p>
                  )}
                </>
              )
            }}
          </form.Field>

          <div className="ml-auto space-y-1.5">
            <FieldLabel>Wallpapers go in</FieldLabel>
            <div role="group" aria-label="List to fill" className="flex gap-1">
              {HALVES.map(({ half: value, label, icon: Icon }) => (
                <Button
                  key={value}
                  type="button"
                  variant={half === value ? 'secondary' : 'ghost'}
                  aria-pressed={half === value}
                  onClick={() => setHalf(value satisfies PlaylistHalf)}
                >
                  <Icon />
                  {label}
                  <span className="text-muted-foreground tabular-nums">{counts[value]}</span>
                </Button>
              ))}
            </div>
            {listError && <FieldError>{listError}</FieldError>}
          </div>
        </>
      )}
    </section>
  )
}
