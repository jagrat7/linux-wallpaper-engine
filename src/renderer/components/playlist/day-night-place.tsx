import { useState } from 'react'
import { useAtomValue } from '@effect/atom-react'
import { ChevronDown, MapPin } from 'lucide-react'
import type { Place } from '@wallpaperx/contracts/playlist'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { sunTimes } from '@/lib/day-night'
import { dataOf, rpcQuery } from '@/lib/rpc'
import { CitySearch } from './city-search'

/** Where the sun is followed: the timezone's city, or one picked over it. */
export function DayNightPlace({
  picked,
  fallback,
  onPick,
}: {
  picked: Place | undefined
  /** When the lists change while no place is known, in words. */
  fallback: string
  /** Undefined goes back to the timezone's city. */
  onPick: (place: Place | undefined) => void
}) {
  const [now] = useState(() => Date.now())
  const [open, setOpen] = useState(false)
  const homes = dataOf(useAtomValue(rpcQuery('playlist.places', { search: '' })))
  const home = homes?.[0]
  const place = picked ?? home
  const pick = (next: Place) => {
    onPick(next === home ? undefined : next)
    setOpen(false)
  }
  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            size="sm"
            variant="ghost"
            title={place && [place.city, place.area].filter(Boolean).join(', ')}
            className="max-w-full min-w-0 shrink"
          >
            <MapPin />
            <span className="truncate">{place?.city ?? 'Choose your city'}</span>
            <ChevronDown className="opacity-50" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-72 p-1">
          <CitySearch home={home} onPick={pick} />
        </PopoverContent>
      </Popover>
      {homes && (
        <p className="text-muted-foreground w-full pl-2 text-xs">
          {place ? sunTimes(place, now) : `Until you choose, the lists change at ${fallback}`}
          {!picked && home && (
            <span className="block">Guessed from your timezone. Not near you? Pick your city.</span>
          )}
        </p>
      )}
    </>
  )
}
