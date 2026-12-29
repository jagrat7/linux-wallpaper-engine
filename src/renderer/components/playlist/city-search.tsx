import { useDeferredValue, useState } from 'react'
import { useAtomValue } from '@effect/atom-react'
import { LocateFixed } from 'lucide-react'
import type { Place } from '@wallpaperx/contracts/playlist'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { dataOf, rpcQuery } from '@/lib/rpc'

/** Finds a city by name, or offers to look it up until something is typed. */
export function CitySearch({
  onPick,
  onLocate,
  locating,
}: {
  onPick: (place: Place) => void
  onLocate: () => void
  locating: boolean
}) {
  const [text, setText] = useState('')
  const search = useDeferredValue(text.trim())
  const found = dataOf(useAtomValue(rpcQuery('playlist.places', { search })))
  // The last answer stays up while the next is on its way, so the list does not blink
  const [last, setLast] = useState(found)
  if (found && found !== last) setLast(found)
  const places = search ? (found ?? last) : []
  return (
    <form
      onSubmit={(event) => {
        // It sits in the playlist's own form, which Enter would save
        event.preventDefault()
        event.stopPropagation()
        if (search && search === text.trim() && found?.[0]) onPick(found[0])
      }}
    >
      <Input
        aria-label="City"
        placeholder="Type your city"
        value={text}
        onChange={(event) => setText(event.target.value)}
        autoComplete="off"
        className="h-8"
      />
      <ul aria-label="Cities" className="scrollbar-styled mt-1 max-h-64 overflow-y-auto">
        {places?.map((place) => (
          <li key={`${place.latitude},${place.longitude},${place.city}`}>
            <Button
              type="button"
              variant="ghost"
              className="h-auto w-full flex-col items-start gap-0 px-2 py-1.5 text-left"
              onClick={() => onPick(place)}
            >
              <span className="w-full truncate">{place.city}</span>
              <span className="text-muted-foreground w-full truncate text-xs font-normal">
                {place.area}
              </span>
            </Button>
          </li>
        ))}
      </ul>
      {!text.trim() && (
        <Button
          type="button"
          variant="ghost"
          className="w-full justify-start px-2"
          title="Looks up your city online, from your internet address"
          disabled={locating}
          onClick={onLocate}
        >
          <LocateFixed />
          {locating ? 'Finding…' : 'Use my location'}
        </Button>
      )}
      {search && found?.length === 0 && (
        <p className="text-muted-foreground px-2 py-1.5 text-sm">
          No city by that name. Try a larger one near you.
        </p>
      )}
    </form>
  )
}
