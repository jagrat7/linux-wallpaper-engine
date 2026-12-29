import { use, useId } from 'react'
import { ArrowLeftRight, Plus, RotateCcw, Spline, Trash2 } from 'lucide-react'
import {
  MAKER_HANDLE_MODES,
  type MakerPath,
  type MakerPathPoint,
} from '@wallpaperx/contracts/maker'
import { pathHandles } from '@wallpaperx/maker-path'
import { Button } from '@/components/ui/button'
import { IconButton } from '@/components/ui/icon-button'
import { SelectControl } from '@/components/settings/controls/select-control'
import type { MakerChange } from '@/hooks/use-maker-editor'
import { changeLayer } from '@/lib/maker'
import { appendPoint, movePathHandle, removePoint, reversePath, stillPath } from '@/lib/maker-paths'
import { InspectorRow } from './inspector-row'
import { PATH_FIELD, PathContext } from './path-context'
import { PathCoords } from './path-coords'

export function PathSettings({ path, change }: { path: MakerPath; change: MakerChange }) {
  const { editing, edit, index, pick, timeline, supported } = use(PathContext)
  const animated = Object.values(path.tracks ?? {}).some((keys) => keys.length)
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
      {(supported || animated) && (
        <div className="flex gap-1">
          <Button size="xs" variant="outline" className="flex-1" onClick={timeline}>
            {animated ? 'Edit path animation' : 'Animate path'}
          </Button>
          {animated && (
            <Button size="xs" variant="ghost" onClick={() => update(stillPath)}>
              Remove animation
            </Button>
          )}
        </div>
      )}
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
          triggerClassName={PATH_FIELD}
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
      <PathCoords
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
            triggerClassName={PATH_FIELD}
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
          <PathCoords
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
            triggerClassName={PATH_FIELD}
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
