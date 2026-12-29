import { useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { boneId } from '@wallpaperx/puppet/skeleton'
import { SelectControl } from '@/components/settings/controls/select-control'
import { IconButton } from '@/components/ui/icon-button'
import {
  addShape,
  editBody,
  removeShape,
  renameShape,
  setExpression,
  shapeVertices,
  type Point,
} from '@/lib/puppet-edit'
import { cn } from '@/lib/utils'
import { InspectorRow } from '../inspector-row'
import { NameField } from '../name-field'
import { PANEL_FIELD } from '../number-field'
import { SwitchRow } from '../switch-row'
import { ValueSlider } from '../value-slider'
import { PickList } from './pick-list'
import { PuppetViewport } from './puppet-viewport'
import { restPose } from './rest-pose'
import { StepPanel } from './step-panel'
import { PanelGroup } from './panel-group'
import { useVertexTool } from './use-vertex-tool'
import type { StepProps } from './puppet-editor'

const FIELD = cn(PANEL_FIELD, 'h-7 w-full max-w-none text-xs')

/** Other shapes of the mesh, such as closed eyes, that motions blend to. */
export function ShapesStep({ editing, picture }: StepProps) {
  const { source, edit, model } = editing
  const body = source.puppet
  const shapes = body.blendshapes ?? []
  const [chosen, setChosen] = useState<number | null>(null)
  const shape = shapes.find(({ id }) => id === chosen) ?? shapes[0]
  const moved = new Map(shape?.vertices.map((vertex) => [vertex.id, vertex]))
  const places = body.vertices.map(({ id, position }, index): Point => {
    const [x, y] = moved.get(id ?? index)?.offset ?? [0, 0]
    return [position[0] + x, position[1] + y]
  })
  const tool = useVertexTool({
    body,
    places,
    edit: (picked, by) => shape && edit(shapeVertices(shape.id, picked, by), `shape${shape.id}`),
    settle: editing.settle,
  })

  // The mesh as this shape has it
  const plain = restPose(editing)
  const positions = Float32Array.from(plain.positions)
  const alphas = Float32Array.from(plain.alphas)
  for (const [target, vertex] of editing.sources.entries()) {
    const found = body.vertices[vertex]
    const change = found && moved.get(found.id ?? vertex)
    if (!change) continue
    positions[target * 3] += change.offset[0]
    positions[target * 3 + 1] += change.offset[1]
    alphas[target] *= change.alpha ?? 1
  }
  const settings = typeof shape?.settings === 'object' && shape.settings ? shape.settings : {}
  const setting = (key: string, value: unknown) =>
    shape &&
    edit(
      editBody((current) => ({
        ...current,
        blendshapes: current.blendshapes?.map((one) =>
          one.id === shape.id
            ? {
                ...one,
                settings: {
                  modifierbone: '',
                  modifiermode: 'point',
                  modifierstartdistance: 200,
                  modifierenddistance: 150,
                  ...settings,
                  [key]: value,
                },
              }
            : one,
        ),
      })),
      key,
    )
  const read = (key: string) => Reflect.get(settings, key)
  const near = typeof read('modifierbone') === 'string' ? String(read('modifierbone')) : ''
  const picked = [...tool.picked]
  const first = picked.length > 0 ? body.vertices[picked[0]] : undefined
  const alpha = first ? (moved.get(first.id ?? picked[0])?.alpha ?? 1) : 1

  return (
    <>
      <PuppetViewport
        label="Shapes"
        picture={picture}
        model={model}
        pose={{ ...plain, positions, alphas }}
        tool={shape ? tool.tool : {}}
        overlay={shape ? tool.draw : () => undefined}
      />
      <StepPanel hint="Add a shape and move its points, such as to close an eye. Motions then blend to it.">
        <PanelGroup
          title="Shapes"
          action={
            <IconButton
              icon={Plus}
              size="sm"
              aria-label="Add shape"
              title="Add shape"
              onClick={() => {
                const id = Math.max(0, ...shapes.map((one) => one.id)) + 1
                edit(addShape(`Shape ${id}`))
                setChosen(id)
              }}
            />
          }
        >
          <PickList
            label="Shapes"
            picked={shape?.id ?? null}
            onPick={setChosen}
            rows={shapes.map(({ id, name }) => ({ id, name: name || `Shape ${id}` }))}
          />
        </PanelGroup>
        {shape && (
          <PanelGroup
            title={shape.name || 'Shape'}
            action={
              <IconButton
                icon={Trash2}
                size="sm"
                aria-label="Remove shape"
                title="Remove"
                className="hover:text-destructive"
                onClick={() => edit(removeShape(shape.id))}
              />
            }
          >
            <InspectorRow label="Name">
              {() => (
                <NameField
                  label="Shape name"
                  text={shape.name ?? ''}
                  onRename={(name) => edit(renameShape(shape.id, name))}
                />
              )}
            </InspectorRow>
            {picked.length > 0 && (
              <InspectorRow label="Opacity">
                {(labelId) => (
                  <ValueSlider
                    min={0}
                    max={1}
                    step={0.01}
                    floor={0}
                    ceiling={1}
                    value={alpha}
                    labelledBy={labelId}
                    onChange={(value) =>
                      edit(shapeVertices(shape.id, tool.picked, [0, 0], value), 'shape alpha')
                    }
                  />
                )}
              </InspectorRow>
            )}
            <InspectorRow label="Only near">
              {(labelId) => (
                <SelectControl
                  options={[
                    { value: 'none', label: 'Everywhere' },
                    ...body.bones.map((bone, index) => ({
                      value: String(boneId(bone, index)),
                      label: bone.name || `Bone ${index + 1}`,
                    })),
                  ]}
                  value={near || 'none'}
                  labelledBy={labelId}
                  onChange={(value) => setting('modifierbone', value === 'none' ? '' : value)}
                  triggerClassName={FIELD}
                />
              )}
            </InspectorRow>
            {near !== '' &&
              (
                [
                  ['modifierenddistance', 'All within', 150],
                  ['modifierstartdistance', 'None past', 200],
                ] as const
              ).map(([key, label, initial]) => (
                <InspectorRow key={key} label={label}>
                  {(labelId) => (
                    <ValueSlider
                      min={0}
                      max={Math.max(picture.width, picture.height)}
                      step={1}
                      suffix="px"
                      value={Number(read(key) ?? initial)}
                      labelledBy={labelId}
                      onChange={(value) => setting(key, value)}
                    />
                  )}
                </InspectorRow>
              ))}
            <SwitchRow
              label="For scripts"
              checked={shape.scriptaccess ?? false}
              onChange={(scriptaccess) =>
                edit(
                  editBody((current) => ({
                    ...current,
                    blendshapes: current.blendshapes?.map((one) =>
                      one.id === shape.id ? { ...one, scriptaccess } : one,
                    ),
                  })),
                )
              }
            />
          </PanelGroup>
        )}
        {(body.expressions ?? []).map(({ id, name, blendshapematrix }) => {
          const sets = blendshapematrix
            .filter(({ x = 0 }) => x > 0)
            .map(({ blendshapes }) =>
              Object.fromEntries(
                Object.entries(blendshapes).map(([key, value]) => [key, Number(value) || 0]),
              ),
            )
          return (
            <PanelGroup
              key={id}
              title={`Slider: ${name || id}`}
              action={
                <IconButton
                  icon={Plus}
                  size="sm"
                  aria-label="Add a further mix"
                  title="Add a further mix"
                  onClick={() => edit(setExpression(id, [...sets, {}]))}
                />
              }
            >
              {sets.map((set, place) => (
                // The mixes are told apart by their place on the slider
                // oxlint-disable-next-line react/no-array-index-key
                <div key={place} role="group" aria-label={`At ${place + 1}`}>
                  {sets.length > 1 && (
                    <div className="text-muted-foreground flex items-center justify-between px-1 text-xs">
                      At {place + 1}
                      <IconButton
                        icon={Trash2}
                        size="sm"
                        aria-label={`Remove the mix at ${place + 1}`}
                        title="Remove"
                        onClick={() =>
                          edit(
                            setExpression(
                              id,
                              sets.filter((_, at) => at !== place),
                            ),
                          )
                        }
                      />
                    </div>
                  )}
                  {shapes.map((one) => (
                    <InspectorRow key={one.id} label={one.name || `Shape ${one.id}`}>
                      {(labelId) => (
                        <ValueSlider
                          min={0}
                          max={1}
                          step={0.01}
                          floor={0}
                          ceiling={1}
                          value={set[one.id] ?? 0}
                          labelledBy={labelId}
                          onChange={(value) =>
                            edit(
                              setExpression(
                                id,
                                sets.map((before, at) =>
                                  at === place ? { ...before, [one.id]: value } : before,
                                ),
                              ),
                              `mix${id}:${place}:${one.id}`,
                            )
                          }
                        />
                      )}
                    </InspectorRow>
                  ))}
                </div>
              ))}
            </PanelGroup>
          )
        })}
      </StepPanel>
    </>
  )
}
