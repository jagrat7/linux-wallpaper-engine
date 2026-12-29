import { useState } from 'react'
import { useAtomValue } from '@effect/atom-react'
import type { GeoPoint } from '@wallpaperx/contracts/playlist'
import { FieldError } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { parsePlace, sunTimes } from '@/lib/day-night'
import { dataOf, rpcQuery } from '@/lib/rpc'
import { cn } from '@/lib/utils'
import { plainField } from './plain-field'

/** Where the sun is followed: the timezone's city, or coordinates typed over it. */
export function DayNightPlace({
  value,
  fallback,
  onChange,
  error,
}: {
  value: string
  /** When it changes while no place is known, in words. */
  fallback: string
  onChange: (value: string) => void
  error?: React.ComponentProps<typeof FieldError>['errors']
}) {
  const [now] = useState(() => Date.now())
  const result = useAtomValue(rpcQuery('playlist.timezonePlace'))
  const home = dataOf(result)
  const typed = parsePlace(value)
  const place: GeoPoint | null | undefined = value.trim() ? typed : home
  const times = place && sunTimes(place, now)
  return (
    <>
      <Input
        aria-label="Place"
        className={cn('h-8 w-44 px-1.5 text-sm', plainField)}
        placeholder={home ? `${home.city} (your timezone)` : 'Such as 52.52, 13.41'}
        title="Latitude and longitude, such as 52.52, 13.41"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-invalid={!!error}
        autoComplete="off"
      />
      {error ? (
        <FieldError className="w-full pl-2" errors={error} />
      ) : (
        <p className="text-muted-foreground w-full pl-2 text-xs">
          {times
            ? times
            : place === null && !value.trim()
              ? 'Your timezone names no city. Type a latitude and longitude, or it changes at ' +
                fallback
              : 'Latitude and longitude'}
        </p>
      )}
    </>
  )
}
