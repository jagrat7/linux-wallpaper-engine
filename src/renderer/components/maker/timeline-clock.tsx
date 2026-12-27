import { useState } from 'react'
import type { MakerDocument, MakerLayer } from '@wallpaperx/contracts/maker'
import type { MakerTiming } from '@wallpaperx/contracts/maker-animation'
import { SelectControl } from '@/components/settings/controls/select-control'
import { Input } from '@/components/ui/input'
import type { MakerChange } from '@/hooks/use-maker-editor'
import { changeShared, shareAnimation } from '@/lib/maker-shared-animations'
import {
  animationFor,
  configureAnimation,
  fitsClock,
  lastKey,
  linkTargets,
  type Channel,
} from '@/lib/maker-timeline'

/** Which clock a property plays on: its own, one of the same layer, or one that several layers share. */
export function TimelineClock({
  document,
  layer,
  channel,
  options,
  canShare,
  change,
}: {
  document: MakerDocument
  layer: MakerLayer
  channel: Channel
  options: Channel[]
  canShare: boolean
  change: MakerChange
}) {
  const [error, setError] = useState<string | null>(null)
  const settings = animationFor(document, channel, false)
  const { parent, shared } = settings
  const siblings = linkTargets(options, channel)
  const clocks = document.sharedAnimations ?? []
  const own = clocks.find(({ id }) => id === shared)
  // Without keys there is nothing for a shared clock to play
  const offersShared = canShare && channel.keys.length > 0
  if (!parent && !own && !siblings.length && !offersShared) return null
  const pick = (next: string) => {
    setError(null)
    const [kind, id] = next.split(':')
    const timing =
      kind === 'shared' && id !== 'new'
        ? clocks.find((clock) => String(clock.id) === id)?.timing
        : kind === 'link'
          ? siblings
              .filter(({ property }) => property === id)
              .map((target) => animationFor(document, target, false).timing)[0]
          : undefined
    // What is linked to it comes along to a shared clock
    const fits = ({ length, wraploop }: MakerTiming) =>
      lastKey(channel) <= length - Number(!!wraploop)
    if (timing && !(kind === 'shared' ? fits(timing) : fitsClock(channel, timing)))
      return setError('Move the last key inside the chosen animation first.')
    if (kind === 'shared')
      return change((doc) =>
        shareAnimation(doc, layer.id, channel, id === 'new' ? 'new' : Number(id)),
      )
    change((doc) => {
      const free = shared === undefined ? doc : shareAnimation(doc, layer.id, channel, undefined)
      const { shared: _shared, ...rest } = settings
      return configureAnimation(free, layer.id, channel, {
        ...rest,
        parent: kind === 'link' ? id : undefined,
      })
    })
  }
  return (
    <>
      <span id="timeline-parent">Clock</span>
      <SelectControl
        labelledBy="timeline-parent"
        options={[
          { value: 'own', label: 'Independent' },
          ...siblings.map((c) => ({ value: `link:${c.property}`, label: c.propertyLabel })),
          ...(parent && !siblings.some((c) => c.property === parent)
            ? [{ value: `link:${parent}`, label: parent }]
            : []),
          ...(offersShared || own
            ? [
                ...clocks.map(({ id, name }) => ({ value: `shared:${id}`, label: name })),
                { value: 'shared:new', label: 'New shared clock' },
              ]
            : []),
        ]}
        value={parent ? `link:${parent}` : own ? `shared:${own.id}` : 'own'}
        onChange={pick}
        triggerClassName="data-[size=default]:h-7 text-xs"
      />
      {own && (
        <Input
          key={own.id + own.name}
          aria-label="Shared clock name"
          title="Any layer can play on this clock. Changing its timing changes it for all of them."
          className="h-7 w-24 text-xs"
          defaultValue={own.name}
          onBlur={(event) => {
            const name = event.target.value.trim()
            if (name && name !== own.name) change((doc) => changeShared(doc, own.id, { name }))
          }}
        />
      )}
      {error && <span role="alert">{error}</span>}
    </>
  )
}
