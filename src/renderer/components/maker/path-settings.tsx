import { createContext, use, useId, useState } from 'react'
import { ArrowLeftRight, Plus, RotateCcw, Spline, Trash2 } from 'lucide-react'
import {
  MAKER_HANDLE_MODES,
  type MakerDocument,
  type MakerLayer,
  type MakerPath,
  type MakerPathPoint,
  type MakerTurnableLayer,
} from '@wallpaperx/contracts/maker'
import type { MakerTiming } from '@wallpaperx/contracts/maker-animation'
import { pathHandles } from '@wallpaperx/maker-path'
import { Button } from '@/components/ui/button'
import { IconButton } from '@/components/ui/icon-button'
import { SelectControl } from '@/components/settings/controls/select-control'
import type { MakerChange } from '@/hooks/use-maker-editor'
import { changeLayer, keyed } from '@/lib/maker'
import {
  animateFollower,
  appendPoint,
  canFollow,
  setFollower,
  stopFollower,
  movePathHandle,
  removePoint,
  reversePath,
} from '@/lib/maker-paths'
import { InspectorRow } from './inspector-row'
import { NumberField, PANEL_FIELD } from './number-field'
import { SwitchRow } from './switch-row'
import { ValueSlider } from './value-slider'

export const PathContext = createContext<{
  editing: boolean
  edit: (id?: number) => void
  index: number
  pick: (index: number) => void
  timeline: () => void
}>({ editing: false, edit: () => {}, index: 0, pick: () => {}, timeline: () => {} })

const FIELD = PANEL_FIELD + ' h-7 w-full max-w-none text-xs'
type Pair = MakerPathPoint['position']

function Coords({ label, value, set }: { label: string; value: Pair; set: (value: Pair) => void }) {
  return (
    <InspectorRow label={label}>
      {(id) => (
        <div role="group" aria-labelledby={id} className="flex flex-1 gap-1">
          {(['X', 'Y'] as const).map((axis, i) => (
            <NumberField
              key={axis}
              label={label + ' ' + axis}
              value={value[i]}
              step={1}
              prefix={axis}
              className="flex-1"
              onChange={(n) => set(i ? [value[0], n] : [n, value[1]])}
            />
          ))}
        </div>
      )}
    </InspectorRow>
  )
}

export function PathSettings({ path, change }: { path: MakerPath; change: MakerChange }) {
  const { editing, edit, index, pick } = use(PathContext)
  const pointLabel = useId()
  const point = path.points[index]
  const handles = pathHandles(path, index)
  const update = (edit: (item: MakerPath) => MakerPath) =>
    change((current) =>
      changeLayer(current, path.id, (item) => (item.kind === 'path' ? edit(item) : item)),
    )
  const patch = (fields: Partial<MakerPathPoint>) =>
    update((item) => ({
      ...item,
      points: item.points.toSpliced(index, 1, { ...item.points[index], ...fields }),
    }))
  if (path.locked) return null
  return (
    <div className="mt-2 space-y-2">
      <Button
        size="sm"
        variant={editing ? 'secondary' : 'outline'}
        className="w-full"
        onClick={() => edit(editing ? undefined : path.id)}
      >
        <Spline />
        {editing ? 'Finish editing path' : 'Edit path in scene'}
      </Button>
      {editing && (
        <p className="text-muted-foreground px-1 text-xs">
          Click to add a point. Drag a point or its handles to shape the curve.
        </p>
      )}
      <div className="flex items-center gap-1">
        <span className="sr-only" id={pointLabel}>
          Selected point
        </span>
        <SelectControl
          labelledBy={pointLabel}
          size="sm"
          triggerClassName={FIELD}
          value={String(index)}
          options={path.points.map((_, i) => ({ label: 'Point ' + (i + 1), value: String(i) }))}
          onChange={(value) => pick(Number(value))}
        />
        <IconButton
          icon={Plus}
          aria-label="Add point"
          title="Add point"
          disabled={path.points.length >= 512}
          onClick={() => {
            const [x, y] = path.points.at(-1)!.position
            update((item) => appendPoint(item, [x + 100, y]))
            pick(path.points.length)
          }}
        />
        <IconButton
          icon={Trash2}
          aria-label="Remove point"
          title="Remove point"
          disabled={path.points.length <= 2}
          onClick={() => {
            update((item) => removePoint(item, index))
            pick(Math.min(index, path.points.length - 2))
          }}
        />
      </div>
      <Coords
        label="Point position"
        value={point.position}
        set={(position) => patch({ position })}
      />
      <InspectorRow
        label="Handles"
        trailing={
          <IconButton
            size="sm"
            icon={RotateCcw}
            aria-label="Reset handles"
            title="Reset handles"
            onClick={() => patch({ mode: 'Auto', incoming: undefined, outgoing: undefined })}
          />
        }
      >
        {(id) => (
          <SelectControl
            labelledBy={id}
            triggerClassName={FIELD}
            value={point.mode}
            options={MAKER_HANDLE_MODES.map((value) => ({ label: value, value }))}
            onChange={(mode) => {
              const initial =
                point.mode === 'Corner'
                  ? pathHandles(
                      {
                        ...path,
                        points: path.points.toSpliced(index, 1, { ...point, mode: 'Auto' }),
                      },
                      index,
                    )
                  : handles
              patch({ mode, ...initial })
            }}
          />
        )}
      </InspectorRow>
      {(point.mode === 'Mirror' || point.mode === 'Independent') &&
        (['incoming', 'outgoing'] as const).map((side) => (
          <Coords
            key={side}
            label={side === 'incoming' ? 'Incoming' : 'Outgoing'}
            value={handles[side]}
            set={(offset) => update((item) => movePathHandle(item, index, side, offset))}
          />
        ))}
      <div className="flex gap-1">
        <Button
          variant="outline"
          size="xs"
          className="flex-1"
          onClick={() => update((item) => ({ ...item, closed: !item.closed }))}
        >
          {path.closed ? 'Open path' : 'Close path'}
        </Button>
        <Button
          variant="outline"
          size="xs"
          className="flex-1"
          onClick={() => {
            update(reversePath)
            pick(
              path.closed
                ? (path.points.length - index) % path.points.length
                : path.points.length - 1 - index,
            )
          }}
        >
          <ArrowLeftRight />
          Reverse path
        </Button>
      </div>
      <InspectorRow label="Curve quality">
        {(id) => (
          <SelectControl
            labelledBy={id}
            triggerClassName={FIELD}
            value={String(path.quality)}
            options={['Low', 'Normal', 'High'].map((label, i) => ({ label, value: String(i) }))}
            onChange={(value) =>
              update((item) => ({ ...item, quality: value === '0' ? 0 : value === '2' ? 2 : 1 }))
            }
          />
        )}
      </InspectorRow>
    </div>
  )
}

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
  if ((!paths.length && !follow) || layer.locked) return null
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
              update((item) =>
                setFollower(document, item, value === 'off' ? undefined : Number(value)),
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
