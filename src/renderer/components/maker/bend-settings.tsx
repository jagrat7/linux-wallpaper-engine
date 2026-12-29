import { use } from 'react'
import { makerLayerEffects } from '@wallpaperx/contracts/maker'
import { SelectControl } from '@/components/settings/controls/select-control'
import { Button } from '@/components/ui/button'
import { canBend, setBend } from '@/lib/maker-paths'
import { InspectorRow } from './inspector-row'
import { NumberField } from './number-field'
import { PATH_FIELD, PathContext, pathUser, type PathUserProps } from './path-context'
import { PathProgress } from './path-progress'
import { PathSelect } from './path-select'
import { SwitchRow } from './switch-row'

const bendModes = [
  { value: 'fixed', label: 'Fixed length' },
  { value: 'stretch', label: 'Stretch from start' },
  { value: 'reveal', label: 'Reveal' },
] as const
const textBendModes = [
  { value: 'characters', label: 'Characters along path' },
  { value: 'words', label: 'Words along path' },
  ...bendModes,
] as const

/** Lays a picture, solid or caption along a path instead of flat on the canvas. */
export function BendSettings(props: PathUserProps) {
  const { layer, change } = props
  const { edit, supported } = use(PathContext)
  const { paths, update } = pathUser(props)
  const bend = 'bend' in layer ? layer.bend : undefined
  if (layer.locked || (!bend && (!paths.length || !canBend(layer)))) return null
  const patch = (fields: Partial<typeof bend & object>, group?: string) =>
    update(
      (item) =>
        canBend(item) && item.bend ? { ...item, bend: { ...item.bend, ...fields } } : item,
      group && `${group}:${layer.id}`,
    )
  const path = paths.find(({ id }) => id === bend?.source)
  const pieces = bend?.mode === 'characters' || bend?.mode === 'words'
  const slides = pieces || bend?.mode === 'fixed'
  return (
    <section className="border-border/60 my-2 space-y-1 border-b pb-2" aria-label="Path bending">
      <PathSelect
        label="Bend along path"
        paths={paths}
        source={bend?.source}
        onChange={(source) => change((current) => setBend(current, layer.id, source))}
      />
      {!supported && (
        <p className="text-muted-foreground p-1 text-xs">
          Update the renderer to bend layers on the desktop.
        </p>
      )}
      {bend && (
        <>
          <InspectorRow label="Mode">
            {(id) => (
              <SelectControl
                labelledBy={id}
                triggerClassName={PATH_FIELD}
                value={bend.mode}
                options={layer.kind === 'text' ? textBendModes : bendModes}
                onChange={(mode) => patch({ mode })}
              />
            )}
          </InspectorRow>
          {pieces && makerLayerEffects(layer).length > 0 && (
            <p className="text-muted-foreground p-1 text-xs">
              Effects don’t show in this mode. Choose Fixed length to keep them.
            </p>
          )}
          <PathProgress
            layer={layer}
            property="pathdeformprogress"
            value={bend.progress}
            onChange={(progress) => patch({ progress }, 'bend')}
            update={update}
          />
          {!pieces &&
            (['width', 'length'] as const)
              .filter((side) => side === 'width' || bend.mode === 'fixed')
              .map((side) => (
                <InspectorRow
                  key={side}
                  label={side === 'width' ? 'Width (0 = layer height)' : 'Length (0 = layer width)'}
                >
                  {(id) => (
                    <NumberField
                      labelledBy={id}
                      className="flex-1"
                      min={0}
                      max={100000}
                      step={1}
                      suffix="px"
                      value={bend[side] ?? 0}
                      onChange={(value) => patch({ [side]: value || undefined }, side)}
                    />
                  )}
                </InspectorRow>
              ))}
          {bend.mode === 'reveal' && (
            <InspectorRow label="Soft end">
              {(id) => (
                <NumberField
                  labelledBy={id}
                  className="flex-1"
                  min={0}
                  max={100000}
                  step={1}
                  suffix="px"
                  value={bend.feather ?? 0}
                  onChange={(feather) => patch({ feather: feather || undefined }, 'feather')}
                />
              )}
            </InspectorRow>
          )}
          {pieces && (
            <SwitchRow
              label="Turn along path"
              checked={!bend.level}
              onChange={(turn) => patch({ level: turn ? undefined : true })}
            />
          )}
          {slides && path && !path.closed && (
            <>
              <SwitchRow
                label="Slide in from before the start"
                checked={!!bend.slideIn}
                onChange={(on) => patch({ slideIn: on || undefined })}
              />
              <SwitchRow
                label="Slide out past the end"
                checked={!!bend.slideOut}
                onChange={(on) => patch({ slideOut: on || undefined })}
              />
            </>
          )}
          <Button size="xs" variant="outline" onClick={() => edit(bend.source)}>
            Edit source path
          </Button>
        </>
      )}
    </section>
  )
}
