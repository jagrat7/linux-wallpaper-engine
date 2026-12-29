import { SelectControl } from '@/components/settings/controls/select-control'
import { Switch } from '@/components/ui/switch'
import { Curve, type KeyDrag } from './timeline-curve'
import { useEffect, useEffectEvent, useState } from 'react'
import { MAKER_PREVIEW_FPS } from '@wallpaperx/contracts/maker'
import { ChevronLeft, ChevronRight, DiamondPlus, DiamondMinus, Play, Pause } from 'lucide-react'
import type { MakerDocument, MakerLayer } from '@wallpaperx/contracts/maker'
import {
  DEFAULT_TIMING,
  curveKeys,
  playbackFrame,
  type MakerPlayhead,
  sampleKeys,
  type MakerTiming,
  type MakerKey,
} from '@wallpaperx/contracts/maker-animation'
import { Button } from '@/components/ui/button'
import { IconButton } from '@/components/ui/icon-button'
import { useCanDrawSpace } from '@/hooks/use-can-draw-space'
import type { MakerChange } from '@/hooks/use-maker-editor'
import {
  channels,
  editKeys,
  lastKey,
  moveKey,
  animationFor,
  configureAnimation,
  eventsOf,
  groupOf,
  setEvents,
  type Channel,
} from '@/lib/maker-timeline'
import { cn } from '@/lib/utils'
import { layerLocked, needsSpace } from '@/lib/maker'
import { changeShared, lastSharedKey } from '@/lib/maker-shared-animations'
import { NumberField } from './number-field'
import { TimelineClock } from './timeline-clock'
import { TimelineEvents } from './timeline-events'
import { TimelineSheet } from './timeline-sheet'

const modes = [
  { value: 'loop', label: 'Loop' },
  { value: 'mirror', label: 'Mirror' },
  { value: 'single', label: 'Once' },
  { value: 'timeofday', label: 'Time of day' },
] as const

/** The clock at a part of the day. */
const timeOfDay = (part: number) => {
  const minutes = Math.round(part * 24 * 60)
  return [Math.floor(minutes / 60), minutes % 60].map((n) => String(n).padStart(2, '0')).join(':')
}

export function Timeline({
  document,
  layer,
  path,
  change,
  seek,
  showPathAt,
  live,
  canWrapLoop,
  canAnimateLayers,
  canDrawParticles,
  canRunEvents,
  canShare,
}: {
  document: MakerDocument
  layer: MakerLayer | null
  /** The camera path to key, rather than the camera itself. */
  path?: number
  change: MakerChange
  seek: (frame: MakerPlayhead) => void
  /** Shows the selected path as it is at a time of the scene, for its points to be edited there. */
  showPathAt: (seconds: number) => void
  live: boolean
  canWrapLoop: boolean
  canAnimateLayers: boolean
  canDrawParticles: boolean
  canRunEvents: boolean
  /** Whether the renderer plays shared animations and ones that follow the time of day. */
  canShare: boolean
}) {
  const [seconds, setSeconds] = useState(0)
  const [end, setEnd] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [sheet, setSheet] = useState(false)
  const [selected, setSelected] = useState('')
  const [drag, setDrag] = useState<KeyDrag | null>(null)
  // As in the inspector, depth has nothing to act on while camera parallax is off
  const parallax = document.scene?.values.cameraparallax === true
  const canDrawSpace = useCanDrawSpace()
  const moves = layer && (canDrawSpace || !needsSpace(layer)) ? layer : null
  const options = channels(moves, canAnimateLayers, {
    space: document.space !== undefined,
    path,
    own: document.effects,
    canDrawParticles,
  }).filter(({ field }) => parallax || !field.startsWith('parallaxDepth.'))
  const channel =
    options.find((option) => option.id === selected) ??
    options.find((option) => option.keys.length) ??
    options[0]
  const discrete = channel?.field === 'visible.0'
  // A locked layer's place is as fixed here as on the canvas
  const isFixed = ({ property }: Channel) =>
    ['origin', 'scale', 'angles', 'pathprogress'].includes(property) &&
    layer !== null &&
    layerLocked(document, layer)
  const locked = layer !== null && channel !== undefined && isFixed(channel)
  const settings = channel
    ? animationFor(document, channel, canWrapLoop)
    : { timing: DEFAULT_TIMING }
  const { timing, relative } = settings
  // One linked to a property on a shared clock plays on it too
  const shared =
    channel && channel.owner.animations?.[groupOf(channel.owner, channel.property)]?.shared
  const { length, fps, mode, wraploop } = timing
  // A day passes once, here in the time its frames take
  const once = mode === 'single' || mode === 'timeofday'
  const elapsed = seconds * fps
  const sample = end && Math.abs(elapsed - length) < 1e-7 ? length : playbackFrame(elapsed, timing)
  const maximum = wraploop ? length - 1 : length
  const frame = Math.min(maximum, Math.round(sample))
  const keys = moveKey(channel?.keys ?? [], drag)
  const curve = curveKeys(keys, timing)
  const events = channel ? eventsOf(channel) : []
  const current = keys.find((key) => key.frame === frame)
  const value = discrete
    ? ((curve.findLast((key) => key.frame <= frame) ?? curve[0])?.value ?? channel.base)
    : sampleKeys(curve, frame, relative ? 0 : (channel?.base ?? 0))
  const jump = (at: number, clock = timing) => {
    setPlaying(false)
    const target = Math.min(Math.round(at), clock.length - Number(!!clock.wraploop))
    setEnd(target === clock.length)
    setSeconds(target / clock.fps)
  }
  // Keep the cycle and direction when pausing a mirror or a repeated loop.
  const pause = () => {
    if (!playing) return
    setPlaying(false)
    const reverse = mode === 'mirror' && elapsed % (2 * length) >= length
    // A loop's last frame is the next pass's first one, so stop before it
    const stop = mode === 'loop' ? Math.min(frame, length - 1) : frame
    setSeconds((elapsed + (reverse ? sample - stop : stop - sample)) / fps)
  }
  const preview = useEffectEvent(seek)
  useEffect(() => {
    if (live) preview({ seconds, end })
  }, [seconds, end, live])
  // A path's points are drawn and keyed where the timeline is, also when the path is picked later
  const showPath = useEffectEvent(showPathAt)
  const isPath = layer?.kind === 'path'
  useEffect(() => {
    if (isPath) showPath(seconds)
  }, [seconds, isPath])
  const startTime = useEffectEvent(() => seconds)
  useEffect(() => {
    if (!playing) return undefined
    const start = performance.now()
    const from = startTime()
    const tick = () => {
      const time = from + (performance.now() - start) / 1000
      if (once && time * fps >= length) {
        setSeconds(length / fps)
        setPlaying(false)
      } else setSeconds(time)
    }
    const timer = setInterval(tick, 1000 / MAKER_PREVIEW_FPS)
    return () => clearInterval(timer)
  }, [playing, length, once, fps])
  function configure(patch: Partial<MakerTiming>, offsets = relative) {
    if (!layer || !channel || locked) return
    const next = { ...timing, ...patch }
    if (next.mode !== 'loop' || !next.wraploop) delete next.wraploop
    jump(frame, next)
    change((doc) => {
      const changed = configureAnimation(doc, layer.id, channel, {
        ...settings,
        timing: next,
        relative: offsets,
      })
      return shared === undefined ? changed : changeShared(changed, shared, { timing: next })
    })
  }
  function write(key?: MakerKey, from = frame) {
    if (!layer || !channel || locked) return
    setSelected(channel.id)
    jump(key?.frame ?? frame)
    change((doc) => editKeys(doc, layer.id, channel, from, key, settings))
  }
  const toggle = current ? 'Remove keyframe' : 'Add keyframe'
  return (
    <section aria-label="Timeline" className="min-w-0 p-2 text-xs">
      <div
        className="flex flex-wrap items-center gap-1"
        onFocus={(event) => {
          if (event.target instanceof HTMLInputElement) pause()
        }}
      >
        <IconButton
          icon={playing ? Pause : Play}
          disabled={!live}
          aria-label={playing ? 'Pause' : 'Play'}
          onClick={() => {
            if (playing) return pause()
            if (end || (once && elapsed >= length)) jump(0)
            setPlaying(true)
          }}
        />
        <IconButton
          icon={ChevronLeft}
          aria-label="Previous keyframe"
          onClick={() => jump(keys.findLast((k) => k.frame < frame)?.frame ?? 0)}
        />
        <NumberField label="Frame" value={frame} min={0} max={maximum} step={1} onChange={jump} />
        <IconButton
          icon={ChevronRight}
          aria-label="Next keyframe"
          onClick={() => jump(keys.find((k) => k.frame > frame)?.frame ?? length)}
        />
        <span className="text-muted-foreground tabular-nums">
          {mode === 'timeofday' ? timeOfDay(frame / length) : (frame / fps).toFixed(2) + ' s'}
        </span>
        <Button
          size="xs"
          variant={sheet ? 'secondary' : 'ghost'}
          aria-pressed={sheet}
          title="Show the keyframes of every channel, to edit several at once"
          onClick={() => setSheet(!sheet)}
        >
          All keyframes
        </Button>
        <span className="ml-auto">Frames</span>
        <NumberField
          label="Length in frames"
          value={length}
          min={
            channel && !wraploop
              ? Math.max(
                  1,
                  shared === undefined ? lastKey(channel) : lastSharedKey(document, shared),
                )
              : 1
          }
          max={36000}
          step={1}
          onChange={(n) => configure({ length: Math.round(n) })}
        />
        <NumberField
          label="Frames per second"
          value={fps}
          min={1}
          max={120}
          step={1}
          onChange={(n) => configure({ fps: Math.round(n) })}
        />
        fps
        <span id="timeline-mode" className="sr-only">
          Playback mode
        </span>
        <SelectControl
          labelledBy="timeline-mode"
          options={modes.filter(({ value }) => value !== 'timeofday' || canShare || mode === value)}
          value={mode}
          onChange={(next) => configure({ mode: next })}
          triggerClassName="data-[size=default]:h-7 text-xs"
        />
        {channel && mode === 'loop' && (canWrapLoop || wraploop) && (
          <label className="flex items-center gap-1">
            <Switch
              checked={!!wraploop}
              onCheckedChange={(checked) => configure({ wraploop: checked })}
            />
            Smooth loop
          </label>
        )}
      </div>
      {locked && <p>Unlock this layer to change its movement.</p>}
      {wraploop && !canWrapLoop && <p>Update the renderer for smooth loops on the desktop.</p>}
      {!live && <p>Live playback needs the desktop app and a renderer with live editing.</p>}
      {layer?.kind === 'image' &&
        layer.effects.some((effect) => effect.effect === 'cursorripple' && effect.visible) && (
          <p>Scrubbing changes Cursor Ripple settings. Ripples keep moving with the pointer.</p>
        )}
      {layer?.kind === 'particle' && (
        <p>Scrubbing changes the settings. It does not rewind the particles.</p>
      )}
      {mode === 'timeofday' && !canShare && (
        <p>Update the renderer to follow the time of day on the desktop.</p>
      )}
      {sheet && layer ? (
        <TimelineSheet
          key={layer.id}
          document={document}
          layer={layer}
          rows={options.filter((row) => row.keys.length && !row.bound && !isFixed(row))}
          frame={frame}
          current={channel?.id}
          change={change}
          seek={jump}
          select={setSelected}
        />
      ) : (
        <Curve
          curve={curve}
          discrete={discrete}
          keys={keys}
          events={events}
          length={length}
          frame={frame}
          seek={jump}
          drag={drag}
          onDrag={(next) => {
            if (!next) return setDrag(null)
            if (channel?.bound) return
            if (playing) pause()
            const to = Math.min(maximum, Math.max(0, next.to))
            // Another key's frame is taken, so the key waits at the last free one
            if (to !== next.from && channel?.keys.some((key) => key.frame === to)) return
            setDrag({ from: next.from, to })
          }}
          onDrop={({ from, to }) => {
            const key = channel?.keys.find((candidate) => candidate.frame === from)
            if (key && to !== from) write({ ...key, frame: to }, from)
          }}
        />
      )}
      {channel ? (
        <div className="mt-2 flex flex-wrap items-center gap-2" onFocus={pause}>
          <span id="timeline-channel" className="sr-only">
            Channel
          </span>
          <SelectControl
            labelledBy="timeline-channel"
            options={options.map((option) => ({
              value: option.id,
              label: (option.keys.length ? '◆ ' : '') + option.label,
            }))}
            value={channel.id}
            onChange={setSelected}
            triggerClassName="data-[size=default]:h-7 text-xs max-w-60 min-w-28 flex-1"
          />
          {channel.bound ? (
            <span>Remove the user property binding to animate this channel.</span>
          ) : (
            <>
              {layer && (
                <TimelineClock
                  key={channel.id}
                  document={document}
                  layer={layer}
                  channel={channel}
                  options={options}
                  canShare={canShare}
                  change={change}
                />
              )}
              <IconButton
                icon={current ? DiamondMinus : DiamondPlus}
                title={toggle}
                aria-label={toggle}
                pressed={!!current}
                onClick={() => write(current ? undefined : { frame, value })}
              />
              {discrete ? (
                <Switch
                  aria-label="Visible at frame"
                  checked={Boolean(value)}
                  onCheckedChange={(checked) => write({ frame, value: Number(checked) })}
                />
              ) : (
                <>
                  <label
                    className={cn(
                      'flex items-center gap-1',
                      channel.path !== undefined && 'hidden',
                    )}
                  >
                    <Switch
                      checked={!!relative}
                      onCheckedChange={(checked) => configure({}, checked)}
                    />
                    Relative
                  </label>
                  {relative ? 'Offset from ' + Number(channel.base.toFixed(3)) : 'Value'}
                  <NumberField
                    label="Keyframe value"
                    value={value}
                    min={
                      channel.min === undefined
                        ? undefined
                        : channel.min - (relative ? channel.base : 0)
                    }
                    max={
                      channel.max === undefined
                        ? undefined
                        : channel.max - (relative ? channel.base : 0)
                    }
                    step={channel.step}
                    onChange={(next) => write({ ...current, frame, value: next })}
                  />
                </>
              )}
              {current ? (
                <>
                  <span>At</span>
                  <NumberField
                    label="Move keyframe to frame"
                    min={0}
                    max={maximum}
                    step={1}
                    value={frame}
                    onChange={(n) => {
                      const at = Math.round(n)
                      if (!keys.some((k) => k.frame === at)) write({ ...current, frame: at })
                    }}
                  />
                  {!discrete &&
                    (['incoming', 'outgoing'] as const).map((side) => (
                      <label className="flex items-center gap-1" key={side}>
                        {side === 'incoming' ? 'Ease in' : 'Ease out'}
                        <NumberField
                          label={side + ' handle'}
                          className="w-14"
                          min={0}
                          max={0.95}
                          step={0.05}
                          value={current.linear ? 0 : (current[side] ?? 0.5)}
                          onChange={(n) =>
                            write({
                              ...current,
                              // The side left alone stays straight
                              ...(current.linear && { linear: false, incoming: 0, outgoing: 0 }),
                              [side]: n,
                            })
                          }
                        />
                      </label>
                    ))}
                </>
              ) : (
                <span className="text-muted-foreground">Change the value to add a keyframe</span>
              )}
            </>
          )}
        </div>
      ) : (
        <p className="p-2">
          {layer ? 'Choose a layer with animatable properties.' : 'Select a layer to animate it.'}
        </p>
      )}
      {layer && channel && !channel.bound && (keys.length > 0 || events.length > 0) && (
        <TimelineEvents
          key={channel.id}
          events={events}
          frame={frame}
          canRun={canRunEvents}
          seek={jump}
          onChange={(next) => change((doc) => setEvents(doc, layer.id, channel, next))}
        />
      )}
    </section>
  )
}
