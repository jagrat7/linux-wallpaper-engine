import { useState } from 'react'
import { useAtomSet, useAtomValue } from '@effect/atom-react'
import { ChevronDown, MapPin } from 'lucide-react'
import type { AppSettings } from '@wallpaperx/contracts/app'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { sunTimes } from '@/lib/day-night'
import { dataOf, rpcMutation, rpcQuery } from '@/lib/rpc'
import { CitySearch } from './city-search'

const updateSettingsAtom = rpcMutation('settings.update', { invalidates: ['settings.get'] })
const locateAtom = rpcMutation('playlist.locate')

/** Where the sun is followed, for every playlist. Asks to look the city up until it is answered. */
export function DayNightPlace({
  fallback,
}: {
  /** When the lists change while no place is known, in words. */
  fallback: string
}) {
  const [now] = useState(() => Date.now())
  const [open, setOpen] = useState(false)
  const [locating, setLocating] = useState(false)
  const [failed, setFailed] = useState(false)
  const settings = useAtomValue(rpcQuery('settings.get'), dataOf)
  const homes = dataOf(useAtomValue(rpcQuery('playlist.places', { search: '' })))
  const updateSettings = useAtomSet(updateSettingsAtom)
  const locate = useAtomSet(locateAtom, { mode: 'promise' })
  if (!settings || !homes) return null

  const { city } = settings
  const place = city === null || city === 'timezone' ? homes[0] : city
  const save = (next: AppSettings['city']) => {
    updateSettings({ city: next })
    setFailed(false)
    setOpen(false)
  }
  const useLocation = async () => {
    setLocating(true)
    const found = await locate().catch(() => null)
    setLocating(false)
    if (found) return save(found)
    setFailed(true)
    setOpen(true)
  }

  if (city === null && !open && !failed) {
    return (
      <div className="w-full pt-1 pl-2">
        <p className="text-sm">Use your location for sunrise and sunset?</p>
        <p className="text-muted-foreground text-xs">
          Allow looks up your city online, once, from your internet address.
        </p>
        <div className="mt-2 flex flex-wrap gap-1">
          <Button size="sm" disabled={locating} onClick={() => void useLocation()}>
            {locating ? 'Finding…' : 'Allow'}
          </Button>
          <Button size="sm" variant="secondary" disabled={locating} onClick={() => setOpen(true)}>
            Type my city
          </Button>
          <Button size="sm" variant="ghost" disabled={locating} onClick={() => save('timezone')}>
            Not now
          </Button>
        </div>
      </div>
    )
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
          {failed && (
            <p role="alert" className="text-destructive px-2 py-1.5 text-sm">
              Could not find your location. Type your city instead.
            </p>
          )}
          <CitySearch onPick={save} onLocate={() => void useLocation()} locating={locating} />
        </PopoverContent>
      </Popover>
      <p className="text-muted-foreground w-full pl-2 text-xs">
        {place ? sunTimes(place, now) : `Until you choose, the lists change at ${fallback}`}
      </p>
    </>
  )
}
