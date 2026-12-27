import { use, useState } from 'react'
import {
  type MakerDocument,
  type MakerLayer,
  type MakerTurnableLayer,
} from '@wallpaperx/contracts/maker'
import type { MakerTiming } from '@wallpaperx/contracts/maker-animation'
import { Button } from '@/components/ui/button'
import { SelectControl } from '@/components/settings/controls/select-control'
import type { MakerChange } from '@/hooks/use-maker-editor'
import { changeLayer, keyed } from '@/lib/maker'
import { animateFollower, canFollow, setFollower, stopFollower } from '@/lib/maker-paths'
import { InspectorRow } from './inspector-row'
import { NumberField, PANEL_FIELD } from './number-field'
import { SwitchRow } from './switch-row'
import { ValueSlider } from './value-slider'

import { PathContext } from './path-context'

const FIELD = PANEL_FIELD + ' h-7 w-full max-w-none text-xs'

const modes = [
  { value: 'mirror', label: 'Back and forth' },
  { value: 'loop', label: 'Loop' },
  { value: 'single', label: 'Once' },
] as const

/** A path drives motion through the same progress channel as the global timeline. */
export function FollowSettings({
  document,
  layer,
  change,
}: {
  document: MakerDocument
  layer: MakerTurnableLayer
  change: MakerChange
}) {
  const { edit, timeline } = use(PathContext)
  const { follow } = layer
  const keys = layer.tracks?.['pathprogress.0'] ?? []
  const timing = layer.animations?.pathprogress?.timing
  const [config, setConfig] = useState(false)
  const [seconds, setSeconds] = useState(timing ? timing.length / timing.fps : 5)
  const [mode, setMode] = useState<MakerTiming['mode']>(timing?.mode ?? 'mirror')
  const [reverse, setReverse] = useState((keys[0]?.value ?? 0) > (keys.at(-1)?.value ?? 1))
  const [linear, setLinear] = useState(keys[0]?.linear ?? true)
  const paths = document.layers.filter((item) => item.kind === 'path')
  if (document.space || (!paths.length && !follow) || layer.locked) return null
  const update = (edit: (item: MakerTurnableLayer) => MakerLayer, group?: string) =>
    change(
      (current) =>
        changeLayer(current, layer.id, (item) => (item.kind === layer.kind ? edit(item) : item)),
      { group },
    )
  if (!canFollow(layer) && !follow)
    return (
      <p className="text-muted-foreground p-1 text-xs">
        Detach the parent or position animation, script or binding to follow a path.
      </p>
    )
  return (
    <section className="border-border/60 my-2 space-y-1 border-y py-2" aria-label="Path following">
      <InspectorRow label="Follow path">
        {(id) => (
          <SelectControl
            labelledBy={id}
            triggerClassName={FIELD}
            value={String(follow?.source ?? 'off')}
            options={[
              { label: 'None', value: 'off' },
              ...paths.map(({ id, name }) => ({ label: name, value: String(id) })),
            ]}
            onChange={(value) =>
              change((current) =>
                setFollower(current, layer.id, value === 'off' ? undefined : Number(value)),
              )
            }
          />
        )}
      </InspectorRow>
      {follow && (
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
                value={follow.progress * 100}
                onChange={(n) =>
                  update(
                    (item) => ({ ...item, follow: { ...follow, progress: n / 100 } }),
                    'progress:' + layer.id,
                  )
                }
              />
            )}
          </InspectorRow>
          {!keyed(layer, 'angles') && !layer.scripts?.angles && (
            <SwitchRow
              label="Align to path"
              checked={follow.align}
              onChange={(align) => update((item) => ({ ...item, follow: { ...follow, align } }))}
            />
          )}
          <div className="flex flex-wrap gap-1">
            <Button size="xs" variant="outline" onClick={() => edit(follow.source)}>
              Edit source path
            </Button>
            <Button size="xs" variant="outline" onClick={() => setConfig(!config)}>
              {keys.length ? 'Edit animation' : 'Animate'}
            </Button>
            {!!keys.length && (
              <Button size="xs" variant="ghost" onClick={timeline}>
                Timeline
              </Button>
            )}
          </div>
          {!!keys.length && (
            <Button
              size="xs"
              variant="ghost"
              onClick={() => {
                update(stopFollower)
                setConfig(false)
              }}
            >
              Remove animation
            </Button>
          )}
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
                    triggerClassName={FIELD}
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
                  update((item) =>
                    animateFollower(
                      item,
                      { fps: 30, length: Math.max(1, Math.round(seconds * 30)), mode },
                      reverse,
                      linear,
                    ),
                  )
                  setConfig(false)
                  timeline()
                }}
              >
                {keys.length ? 'Replace animation' : 'Animate path following'}
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  )
}
