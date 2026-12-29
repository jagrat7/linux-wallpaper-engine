import { useDeferredValue, useState } from 'react'
import { useAtomValue } from '@effect/atom-react'
import type { Place } from '@wallpaperx/contracts/playlist'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { dataOf, rpcQuery } from '@/lib/rpc'

/** Finds a city by name; the timezone's is offered until something is typed. */
export function CitySearch({
  home,
  onPick,
}: {
  home: Place | undefined
  onPick: (place: Place) => void
}) {
  const [text, setText] = useState('')
  const search = useDeferredValue(text.trim())
  const found = dataOf(useAtomValue(rpcQuery('playlist.places', { search })))
  // The last answer stays up while the next is on its way, so the list does not blink
  const [last, setLast] = useState(found)
  if (found && found !== last) setLast(found)
  const places = search ? (found ?? last) : home && [home]
  return (
    <form
      onSubmit={(event) => {
        // It sits in the playlist's own form, which Enter would save
        event.preventDefault()
        event.stopPropagation()
        const best = search ? found?.[0] : home
        if (search === text.trim() && best) onPick(best)
      }}
    >
      <Input
        aria-label="City"
        placeholder="Search for your city"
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
                {place === home ? 'Guessed from your timezone' : place.area}
              </span>
            </Button>
          </li>
        ))}
      </ul>
      {search && found?.length === 0 && (
        <p className="text-muted-foreground px-2 py-1.5 text-sm">
          No city by that name. Try a larger one near you.
        </p>
      )}
    </form>
  )
}
