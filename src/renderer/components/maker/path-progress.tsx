import { use, useState } from 'react'
import type { MakerLayer, MakerTurnableLayer } from '@wallpaperx/contracts/maker'
import type { MakerTiming } from '@wallpaperx/contracts/maker-animation'
import { SelectControl } from '@/components/settings/controls/select-control'
import { Button } from '@/components/ui/button'
import { animateProgress, stopProgress } from '@/lib/maker-paths'
import { InspectorRow } from './inspector-row'
import { NumberField } from './number-field'
import { PATH_FIELD, PathContext } from './path-context'
import { SwitchRow } from './switch-row'
import { ValueSlider } from './value-slider'

const modes = [
  { value: 'mirror', label: 'Back and forth' },
  { value: 'loop', label: 'Loop' },
  { value: 'single', label: 'Once' },
] as const

const ANIMATE = {
  pathprogress: 'Animate path following',
  pathdeformprogress: 'Animate along path',
} as const

/** Progress along a path, by hand or as a traversal on the global timeline. */
export function PathProgress({
  layer,
  property,
  value,
  onChange,
  update,
}: {
  layer: MakerTurnableLayer
  property: 'pathprogress' | 'pathdeformprogress'
  value: number
  onChange: (value: number) => void
  update: (edit: (item: MakerTurnableLayer) => MakerLayer) => void
}) {
  const { timeline } = use(PathContext)
  const keys = layer.tracks?.[`${property}.0`] ?? []
  const timing = layer.animations?.[property]?.timing
  const [config, setConfig] = useState(false)
  const [seconds, setSeconds] = useState(timing ? timing.length / timing.fps : 5)
  const [mode, setMode] = useState<MakerTiming['mode']>(timing?.mode ?? 'mirror')
  const [reverse, setReverse] = useState((keys[0]?.value ?? 0) > (keys.at(-1)?.value ?? 1))
  const [linear, setLinear] = useState(keys[0]?.linear ?? true)
  return (
    <>
      <InspectorRow label="Progress" animated={!!keys.length}>
        {(id) => (
          <ValueSlider
            labelledBy={id}
            min={0}
            max={100}
            step={0.1}
            floor={0}
            ceiling={100}
            suffix="%"
            value={value * 100}
            onChange={(n) => onChange(n / 100)}
          />
        )}
      </InspectorRow>
      <div className="flex flex-wrap gap-1">
        <Button size="xs" variant="outline" onClick={() => setConfig(!config)}>
          {keys.length ? 'Edit animation' : 'Animate'}
        </Button>
        {!!keys.length && (
          <>
            <Button size="xs" variant="ghost" onClick={timeline}>
              Timeline
            </Button>
            <Button
              size="xs"
              variant="ghost"
              onClick={() => {
                update((item) => stopProgress(item, property))
                setConfig(false)
              }}
            >
              Remove animation
            </Button>
          </>
        )}
      </div>
      {config && (
        <div className="bg-muted/40 space-y-1 rounded-md p-2">
          <InspectorRow label="Travel time">
            {(id) => (
              <NumberField
                labelledBy={id}
                className="flex-1"
                value={seconds}
                onChange={setSeconds}
                min={1 / 30}
                max={1200}
                step={0.1}
                suffix="s"
              />
            )}
          </InspectorRow>
          <InspectorRow label="Playback">
            {(id) => (
              <SelectControl
                labelledBy={id}
                triggerClassName={PATH_FIELD}
                value={mode}
                options={modes}
                onChange={setMode}
              />
            )}
          </InspectorRow>
          <SwitchRow label="Reverse" checked={reverse} onChange={setReverse} />
          <SwitchRow label="Constant speed" checked={linear} onChange={setLinear} />
          {keys.length > 0 && (
            <p className="text-muted-foreground py-1 text-xs">
              This replaces the current progress keys.
            </p>
          )}
          <Button
            size="xs"
            className="w-full"
            onClick={() => {
              const length = Math.max(1, Math.round(seconds * 30))
              update((item) =>
                animateProgress(item, property, { fps: 30, length, mode }, reverse, linear),
              )
              setConfig(false)
              timeline()
            }}
          >
            {keys.length ? 'Replace animation' : ANIMATE[property]}
          </Button>
        </div>
      )}
    </>
  )
}
