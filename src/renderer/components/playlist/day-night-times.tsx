import { Moon, Sun } from 'lucide-react'
import { DAY_NIGHT_SOURCE_OPTIONS, type DayNight } from '@wallpaperx/contracts/playlist'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import type { PlaylistEditorReturn } from '@/hooks/use-playlist-editor'
import { clockToMinutes, minutesToClock } from '@/lib/day-night'
import { cn, findOptionValue } from '@/lib/utils'
import { DayNightPlace } from './day-night-place'
import { plainField } from './plain-field'

const TIMES = [
  { key: 'sunrise', label: 'Day starts', icon: Sun },
  { key: 'sunset', label: 'Night starts', icon: Moon },
] as const

/** When a day and night playlist changes lists: at set times, with the sun, or with the theme. */
export function DayNightTimes({ form }: Pick<PlaylistEditorReturn, 'form'>) {
  return (
    <form.Field name="dayNight">
      {(field) => {
        const { source, sunrise, sunset, location } = field.state.value
        const change = (next: Partial<DayNight>) =>
          field.handleChange({ ...field.state.value, ...next })
        return (
          <div className="-ml-2 flex flex-wrap items-center gap-x-1">
            <Select
              value={source}
              onValueChange={(value) => {
                const next = findOptionValue(DAY_NIGHT_SOURCE_OPTIONS, value)
                if (next) change({ source: next })
              }}
            >
              <SelectTrigger
                size="sm"
                aria-label="Change at"
                className="hover:bg-accent dark:hover:bg-accent/50 gap-1 border-transparent bg-transparent px-2 shadow-none dark:bg-transparent"
              >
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
            {source === 'times' &&
              TIMES.map(({ key, label, icon: Icon }) => (
                <label key={key} title={label} className="flex items-center gap-0.5">
                  <Icon className="text-muted-foreground size-4" aria-hidden />
                  <Input
                    type="time"
                    aria-label={label}
                    className={cn(
                      'h-8 w-auto px-1 text-sm [&::-webkit-calendar-picker-indicator]:hidden',
                      plainField,
                    )}
                    value={minutesToClock(field.state.value[key])}
                    onChange={(event) => {
                      const next = clockToMinutes(event.target.value)
                      if (next !== null) change({ [key]: next })
                    }}
                  />
                </label>
              ))}
            {source === 'sun' && (
              <DayNightPlace
                picked={location}
                fallback={`${minutesToClock(sunrise)} and ${minutesToClock(sunset)}`}
                onPick={(place) => {
                  const { location: _before, ...rest } = field.state.value
                  field.handleChange(place ? { ...rest, location: place } : rest)
                }}
              />
            )}
            {source === 'theme' && (
              <p className="text-muted-foreground text-xs">
                Day with light themes, night with dark
              </p>
            )}
          </div>
        )
      }}
    </form.Field>
  )
}
