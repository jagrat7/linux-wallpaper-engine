import {
  ArrowDown,
  ArrowUp,
  ChartNoAxesGantt,
  Eye,
  EyeOff,
  Plus,
  Trash2,
  Video,
} from 'lucide-react'
import type { MakerDocument } from '@wallpaperx/contracts/maker'
import type { MakerCameraPath } from '@wallpaperx/contracts/maker-space'
import { SelectControl } from '@/components/settings/controls/select-control'
import { Button } from '@/components/ui/button'
import { IconButton } from '@/components/ui/icon-button'
import { Input } from '@/components/ui/input'
import type { MakerChange } from '@/hooks/use-maker-editor'
import { addCameraPath, changeCamera, changeCameraPath, type CameraLayer } from '@/lib/maker-space'
import { cn } from '@/lib/utils'
import { InspectorRow } from './inspector-row'
import { PANEL_FIELD } from './number-field'
import { useSpace } from './space-context'
import { SwitchRow } from './switch-row'
import { ValueSlider } from './value-slider'

const ORDERS = [
  { value: 'random', label: 'Random' },
  { value: 'sequential', label: 'One after another' },
]

interface CameraSettingsProps {
  document: MakerDocument
  layer: CameraLayer
  change: MakerChange
}

/** A camera layer's settings: how much it sees, and the paths it takes. */
export function CameraSettings({ document, layer, change }: CameraSettingsProps) {
  const { view, timeline } = useSpace()
  const space = document.space !== undefined
  const looking = view.look?.layer === layer.id
  const update = (field: string, edit: Partial<CameraLayer>) =>
    change((current) => changeCamera(current, layer.id, (camera) => ({ ...camera, ...edit })), {
      group: `${layer.id}:${field}`,
    })
  const updatePath = (id: number, edit: Partial<MakerCameraPath>) =>
    change((current) => changeCameraPath(current, layer.id, id, (path) => ({ ...path, ...edit })), {
      group: `${layer.id}:path:${id}`,
    })
  const open = (path: number) => {
    view.lookThrough({ layer: layer.id, path })
    timeline()
  }
  const swap = (index: number, by: -1 | 1) => {
    const paths = [...layer.paths]
    paths.splice(index + by, 0, ...paths.splice(index, 1))
    update('order', { paths })
  }

  return (
    <>
      <p className="text-muted-foreground px-1 pb-1 text-xs">
        The wallpaper is seen through the topmost camera shown
      </p>
      <div className="flex gap-1">
        <Button
          size="sm"
          variant={looking ? 'secondary' : 'outline'}
          aria-pressed={looking}
          className="flex-1"
          onClick={() => view.lookThrough(looking ? null : { layer: layer.id })}
        >
          <Video />
          {looking ? 'Stop looking through' : 'Look through'}
        </Button>
        {space && !looking && (
          <Button
            size="sm"
            variant="outline"
            title="Move the camera to where the editor looks from"
            onClick={() => view.alignCamera(layer.id)}
          >
            Move to view
          </Button>
        )}
      </div>
      {space ? (
        <InspectorRow label="Field of view">
          {(labelId) => (
            <ValueSlider
              min={5}
              max={150}
              step={1}
              suffix="°"
              value={layer.fov}
              labelledBy={labelId}
              onChange={(fov) => update('fov', { fov })}
            />
          )}
        </InspectorRow>
      ) : (
        <InspectorRow label="Zoom">
          {(labelId) => (
            <ValueSlider
              min={0.1}
              max={5}
              step={0.01}
              floor={0.01}
              value={layer.zoom}
              labelledBy={labelId}
              onChange={(zoom) => update('zoom', { zoom })}
            />
          )}
        </InspectorRow>
      )}

      <section aria-label="Paths" className="space-y-1 pt-2">
        <div className="flex items-center justify-between">
          <h3 className="text-muted-foreground text-xs font-semibold tracking-wide uppercase">
            Paths
          </h3>
          <Button
            size="xs"
            variant="ghost"
            onClick={() => {
              let added: number | undefined
              change((current) => {
                const next = addCameraPath(current, layer)
                const camera = next.layers.find(({ id }) => id === layer.id)
                added = camera?.kind === 'camera' ? camera.paths.at(-1)?.id : undefined
                return next
              })
              if (added !== undefined) open(added)
            }}
          >
            <Plus />
            Add path
          </Button>
        </div>
        {layer.paths.length === 0 && (
          <p className="text-muted-foreground px-1 py-1 text-xs">
            A path moves the camera between the views you key on it
          </p>
        )}
        <ul className="space-y-1">
          {layer.paths.map((path, index) => {
            const picked = looking && view.look?.path === path.id
            return (
              <li
                key={path.id}
                className={cn('flex items-center gap-0.5 rounded-md', picked && 'bg-accent')}
              >
                <Input
                  aria-label={`Name of path ${index + 1}`}
                  value={path.name}
                  onChange={(event) => updatePath(path.id, { name: event.target.value })}
                  className={cn(PANEL_FIELD, 'h-7 min-w-0 flex-1 text-xs')}
                />
                <IconButton
                  size="sm"
                  icon={ChartNoAxesGantt}
                  pressed={picked}
                  aria-label={`Edit ${path.name} in the timeline`}
                  title="Edit in the timeline"
                  onClick={() => open(path.id)}
                />
                <IconButton
                  size="sm"
                  icon={path.hidden ? EyeOff : Eye}
                  aria-label={path.hidden ? `Play ${path.name}` : `Leave out ${path.name}`}
                  title={path.hidden ? 'Left out' : 'Plays'}
                  onClick={() => updatePath(path.id, { hidden: path.hidden ? undefined : true })}
                />
                {layer.order === 'sequential' && (
                  <>
                    <IconButton
                      size="sm"
                      icon={ArrowUp}
                      disabled={index === 0}
                      aria-label={`Play ${path.name} earlier`}
                      onClick={() => swap(index, -1)}
                    />
                    <IconButton
                      size="sm"
                      icon={ArrowDown}
                      disabled={index === layer.paths.length - 1}
                      aria-label={`Play ${path.name} later`}
                      onClick={() => swap(index, 1)}
                    />
                  </>
                )}
                <IconButton
                  size="sm"
                  icon={Trash2}
                  aria-label={`Remove ${path.name}`}
                  title="Remove"
                  onClick={() => {
                    if (picked) view.lookThrough(null)
                    change(
                      (current) =>
                        changeCamera(current, layer.id, (camera) => ({
                          ...camera,
                          paths: camera.paths.filter(({ id }) => id !== path.id),
                        })),
                      { removed: path.name },
                    )
                  }}
                />
              </li>
            )
          })}
        </ul>
      </section>
      {layer.paths.length > 0 && (
        <>
          <InspectorRow label="Play">
            {(labelId) => (
              <SelectControl
                options={ORDERS}
                value={layer.order}
                labelledBy={labelId}
                onChange={(order) =>
                  update('order', { order: order === 'sequential' ? 'sequential' : 'random' })
                }
                triggerClassName={cn(PANEL_FIELD, 'h-7 w-full max-w-none text-xs')}
              />
            )}
          </InspectorRow>
          <SwitchRow
            label="Start over at the end"
            checked={layer.repeat ?? true}
            onChange={(on) => update('repeat', { repeat: on ? undefined : false })}
          />
          {layer.repeat === false && (
            <SwitchRow
              label="Turn off at the end"
              checked={layer.disableAfter ?? false}
              onChange={(on) => update('disableAfter', { disableAfter: on || undefined })}
            />
          )}
          <SwitchRow
            label="Go on behind another camera"
            checked={layer.background ?? true}
            onChange={(on) => update('background', { background: on ? undefined : false })}
          />
        </>
      )}
    </>
  )
}
