import { Curve } from './timeline-curve'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { MAKER_PREVIEW_FPS } from '@wallpaperx/contracts/maker'
import { ChevronLeft, ChevronRight, DiamondPlus, DiamondMinus, Play, Pause } from 'lucide-react'
import type { MakerDocument, MakerLayer } from '@wallpaperx/contracts/maker'
import {
  DEFAULT_TIMING,
  sampleKeys,
  type MakerTiming,
  type MakerKey,
} from '@wallpaperx/contracts/maker-animation'
import { IconButton } from '@/components/ui/icon-button'
import type { MakerChange } from '@/hooks/use-maker-editor'
import { channels, editKeys, lastKey, playbackFrame } from '@/lib/maker-timeline'
import { NumberField } from './number-field'

const selectStyle = 'bg-muted text-foreground h-7 rounded-md border px-2 text-xs'

export function Timeline({
  document,
  layer,
  change,
  seek,
  live,
}: {
  document: MakerDocument
  layer: MakerLayer | null
  change: MakerChange
  seek: (frame: number) => void
  live: boolean
}) {
  const timing = document.timing ?? DEFAULT_TIMING
  const { length, fps, mode } = timing
  const [position, setPosition] = useState(0)
  // The renderer samples continuously, even on a one-frame-per-second timeline.
  // Snap to an editable whole frame when paused.
  const sample = Math.min(position, length)
  const frame = Math.round(sample)
  const reverse = useRef(false)
  const [playing, setPlaying] = useState(false)
  const [selected, setSelected] = useState('')
  const options = channels(layer)
  const channel =
    options.find((option) => option.id === selected) ??
    options.find((option) => option.keys.length) ??
    options[0]
  const keys = channel?.keys ?? []
  const current = keys.find((key) => key.frame === frame)
  const discrete = channel?.field === 'visible.0'
  const value = discrete
    ? ((keys.findLast((key) => key.frame <= frame) ?? keys[0])?.value ?? channel.base)
    : sampleKeys(keys, frame, channel?.base ?? 0)
  const jump = (at: number) => {
    setPlaying(false)
    reverse.current = false
    setPosition(Math.round(at))
  }
  const preview = useEffectEvent(seek)
  useEffect(() => {
    if (live) preview(playing ? sample : frame)
  }, [frame, sample, playing, live])
  const startFrame = useEffectEvent(() => {
    if (mode === 'mirror') return reverse.current ? 2 * length - frame : frame
    return frame === length ? 0 : frame
  })
  useEffect(() => {
    if (!playing) return undefined
    const start = performance.now()
    const from = startFrame()
    const tick = () => {
      const elapsed = from + ((performance.now() - start) * fps) / 1000
      reverse.current = mode === 'mirror' && elapsed % (2 * length) >= length
      setPosition(playbackFrame(elapsed, { length, mode, fps }))
      if (mode === 'single' && elapsed >= length) setPlaying(false)
    }
    const timer = setInterval(tick, 1000 / MAKER_PREVIEW_FPS)
    return () => clearInterval(timer)
  }, [playing, length, mode, fps])
  function configure(patch: Partial<MakerTiming>) {
    jump(frame)
    change((doc) => ({ ...doc, timing: { ...timing, ...patch } }))
  }
  function write(key?: MakerKey) {
    if (!layer || !channel) return
    setSelected(channel.id)
    jump(key?.frame ?? frame)
    change((doc) => editKeys(doc, layer.id, channel, frame, key))
  }
  const toggle = current ? 'Remove keyframe' : 'Add keyframe'
  return (
    <section
      aria-label="Timeline"
      className="bg-card scrollbar-styled mt-3 max-h-[55%] shrink-0 overflow-auto rounded-lg border p-2 text-xs"
    >
      <div
        className="flex flex-wrap items-center gap-1"
        onFocus={(event) => {
          if (event.target instanceof HTMLInputElement) setPlaying(false)
        }}
      >
        <IconButton
          icon={playing ? Pause : Play}
          disabled={!live}
          aria-label={playing ? 'Pause' : 'Play'}
          onClick={() => setPlaying(!playing)}
        />
        <IconButton
          icon={ChevronLeft}
          aria-label="Previous keyframe"
          onClick={() => jump(keys.findLast((k) => k.frame < frame)?.frame ?? 0)}
        />
        <NumberField label="Frame" value={frame} min={0} max={length} step={1} onChange={jump} />
        <IconButton
          icon={ChevronRight}
          aria-label="Next keyframe"
          onClick={() => jump(keys.find((k) => k.frame > frame)?.frame ?? length)}
        />
        <span className="text-muted-foreground tabular-nums">{(frame / fps).toFixed(2)} s</span>
        <span className="ml-auto">Frames</span>
        <NumberField
          label="Length in frames"
          value={length}
          min={Math.max(1, lastKey(document))}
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
        <select
          className={selectStyle}
          aria-label="Playback mode"
          value={mode}
          onChange={(e) =>
            configure({
              mode:
                e.target.value === 'single'
                  ? 'single'
                  : e.target.value === 'mirror'
                    ? 'mirror'
                    : 'loop',
            })
          }
        >
          <option value="loop">Loop</option>
          <option value="mirror">Mirror</option>
          <option value="single">Once</option>
        </select>
      </div>
      {!live && <p>Live playback needs the desktop app and a renderer with live editing.</p>}
      <Curve discrete={discrete} keys={keys} length={length} frame={frame} seek={jump} />
      {channel ? (
        <div className="mt-2 flex flex-wrap items-center gap-2" onFocus={() => setPlaying(false)}>
          <select
            className={selectStyle + ' max-w-60 min-w-28 flex-1'}
            aria-label="Channel"
            value={channel.id}
            onChange={(e) => setSelected(e.target.value)}
          >
            {options.map((option) => (
              <option key={option.id} value={option.id}>
                {option.keys.length ? '◆ ' : ''}
                {option.label}
              </option>
            ))}
          </select>
          {channel.bound ? (
            <span>Remove the user property binding to animate this channel.</span>
          ) : (
            <>
              <IconButton
                icon={current ? DiamondMinus : DiamondPlus}
                title={toggle}
                aria-label={toggle}
                pressed={!!current}
                onClick={() => write(current ? undefined : { frame, value })}
              />
              Value{' '}
              <NumberField
                label="Keyframe value"
                value={value}
                min={channel.min}
                max={channel.max}
                step={channel.step}
                onChange={(n) =>
                  write({
                    ...current,
                    frame,
                    value: discrete ? Math.round(n) : n,
                  })
                }
              />
              {current ? (
                <>
                  <span>At</span>
                  <NumberField
                    label="Move keyframe to frame"
                    min={0}
                    max={length}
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
                          min={0.05}
                          max={0.95}
                          step={0.05}
                          value={current[side] ?? 0.5}
                          onChange={(n) => write({ ...current, [side]: n })}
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
        <p className="p-2">Select a picture or solid to animate it.</p>
      )}
    </section>
  )
}
