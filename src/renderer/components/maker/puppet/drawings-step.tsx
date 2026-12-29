import { useRef, useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { poseModel } from '@wallpaperx/puppet/pose'
import { SelectControl } from '@/components/settings/controls/select-control'
import { Button } from '@/components/ui/button'
import { IconButton } from '@/components/ui/icon-button'
import {
  addAppearance,
  addAppearances,
  changeAppearances,
  faceAt,
  islandName,
  islands,
  type Point,
} from '@/lib/puppet-edit'
import { cn } from '@/lib/utils'
import { InspectorRow } from '../inspector-row'
import { NameField } from '../name-field'
import { NumberField, PANEL_FIELD } from '../number-field'
import { PickList } from './pick-list'
import { PuppetViewport } from './puppet-viewport'
import { restPose } from './rest-pose'
import { StepPanel } from './step-panel'
import { PanelGroup } from './panel-group'
import type { StepProps } from './puppet-editor'

const FIELD = cn(PANEL_FIELD, 'h-7 w-full max-w-none text-xs')

/** Drawings that take each other's place, such as open and closed eyes. */
export function DrawingsStep({ editing, picture }: StepProps) {
  const { source, edit, model } = editing
  const body = source.puppet
  const groups = body.appearancegroups ?? []
  const pieces = islands(body)
  const [piece, setPiece] = useState<number | null>(null)
  const [aligning, setAligning] = useState<{ group: number; id: number } | null>(null)
  const last = useRef<Point | null>(null)
  const taken = new Set(
    groups.flatMap(({ vertexislands = [], appearances }) => [
      ...vertexislands,
      ...appearances.flatMap((one) => one.vertexislands ?? []),
    ]),
  )
  const group = groups.find(({ id }) => id === aligning?.group)
  const aligned = group?.appearances.find(({ id }) => id === aligning?.id)
  // While a drawing is lined up, it shows over the reference instead of at its place on the sheet
  const plain = restPose(editing)
  const swap = model.morphs?.find(
    ({ name }) => aligned && aligned.id !== group?.default && name === `Appearance ${aligned.id}`,
  )
  const pose =
    aligning && swap && model.morphs
      ? poseModel(model, {
          id: 0,
          name: '',
          mode: 'single',
          fps: 1,
          frames: 0,
          tracks: (model.bones ?? []).map(() => [0, 0, 0, 0, 0, 0, 1, 1, 1]),
          disabled: (model.bones ?? []).map(() => true),
          morphs: [{ morph: model.morphs.indexOf(swap), weights: [1] }],
        })
      : {
          // Every drawing where the sheet has it, also the ones folded away until they are picked
          ...plain,
          positions: Float32Array.from(
            editing.sources.flatMap((vertex) => body.vertices[vertex].position.slice(0, 3)),
          ),
          alphas: plain.alphas.map(() => 1),
        }
  const shift = (by: Point) =>
    aligning &&
    edit(
      changeAppearances(aligning.group, (current) => ({
        ...current,
        appearances: current.appearances.map((one) =>
          one.id === aligning.id
            ? { ...one, offset: [one.offset[0] - by[0], one.offset[1] + by[1]] }
            : one,
        ),
      })),
      `align${aligning.group}:${aligning.id}`,
    )

  return (
    <>
      <PuppetViewport
        label="Drawings"
        picture={picture}
        model={model}
        pose={pose}
        tool={
          aligning
            ? {
                cursor: 'move',
                onDown: ({ at }) => {
                  last.current = at
                },
                onDrag: ({ at }) => {
                  if (last.current) shift([at[0] - last.current[0], at[1] - last.current[1]])
                  last.current = at
                },
                onUp: () => {
                  last.current = null
                  editing.settle()
                },
              }
            : {
                onDown: ({ at }) => {
                  const found = faceAt(body, at)
                  if (found) {
                    setPiece(body.vertices[body.faces[found.index][0]].vertexisland ?? 0)
                  }
                },
              }
        }
        overlay={(context, lens) => {
          if (aligning) return
          context.lineWidth = 1
          for (const island of pieces) {
            if (island !== piece && !taken.has(island)) continue
            context.beginPath()
            for (const face of body.faces) {
              if (body.vertices[face[0]].vertexisland !== island) continue
              face.forEach((vertex, corner) => {
                const [x, y] = body.vertices[vertex].position
                context[corner ? 'lineTo' : 'moveTo'](...lens.onCanvas([x, y]))
              })
              context.closePath()
            }
            context.strokeStyle = island === piece ? '#ffd166' : 'rgb(104 207 255 / 0.6)'
            context.stroke()
          }
        }}
      />
      <StepPanel hint="Pick the usual drawing and make it swappable, then add the others to it. Motions pick which one shows.">
        <PanelGroup title="Parts">
          <PickList
            label="Parts"
            picked={piece}
            onPick={(id) => {
              setPiece(id)
              setAligning(null)
            }}
            rows={pieces.map((id, index) => ({
              id,
              name: islandName(body, id, index),
              ...(taken.has(id) && { note: 'Swappable' }),
            }))}
          />
        </PanelGroup>
        {piece !== null && !taken.has(piece) && (
          <div className="flex flex-wrap gap-1 px-1">
            <Button
              size="xs"
              variant="outline"
              onClick={() =>
                edit(addAppearances(piece, islandName(body, piece, pieces.indexOf(piece))))
              }
            >
              <Plus />
              Make swappable
            </Button>
            {groups.map(({ id, name }) => (
              <Button
                key={id}
                size="xs"
                variant="outline"
                onClick={() => edit(addAppearance(id, piece))}
              >
                <Plus />
                Add to {name}
              </Button>
            ))}
          </div>
        )}
        {groups.map((one) => (
          <PanelGroup
            key={one.id}
            title={one.name}
            action={
              <IconButton
                icon={Trash2}
                size="sm"
                aria-label={`Remove ${one.name}`}
                title="Remove"
                className="hover:text-destructive"
                onClick={() => {
                  setAligning(null)
                  edit(changeAppearances(one.id, () => null))
                }}
              />
            }
          >
            <InspectorRow label="Name">
              {() => (
                <NameField
                  label="Name"
                  text={one.name}
                  onRename={(name) =>
                    edit(changeAppearances(one.id, (current) => ({ ...current, name })))
                  }
                />
              )}
            </InspectorRow>
            <InspectorRow label="Usually">
              {(labelId) => (
                <SelectControl
                  options={one.appearances.map(({ id, name }) => ({
                    value: String(id),
                    label: name,
                  }))}
                  value={String(one.default)}
                  labelledBy={labelId}
                  onChange={(value) =>
                    edit(
                      changeAppearances(one.id, (current) => ({
                        ...current,
                        default: Number(value),
                      })),
                    )
                  }
                  triggerClassName={FIELD}
                />
              )}
            </InspectorRow>
            {one.appearances.map((appearance) => {
              const picked = aligning?.group === one.id && aligning.id === appearance.id
              return (
                <div key={appearance.id} className="flex items-center gap-1 px-1 py-0.5">
                  <NameField
                    label="Drawing name"
                    text={appearance.name}
                    onRename={(name) =>
                      edit(
                        changeAppearances(one.id, (current) => ({
                          ...current,
                          appearances: current.appearances.map((other) =>
                            other.id === appearance.id ? { ...other, name } : other,
                          ),
                        })),
                      )
                    }
                  />
                  {appearance.id !== one.reference && (
                    <>
                      <Button
                        size="xs"
                        variant={picked ? 'default' : 'outline'}
                        aria-pressed={picked}
                        disabled={appearance.id === one.default}
                        onClick={() =>
                          setAligning(picked ? null : { group: one.id, id: appearance.id })
                        }
                      >
                        Line up
                      </Button>
                      <IconButton
                        icon={Trash2}
                        size="sm"
                        aria-label={`Remove ${appearance.name}`}
                        title="Remove"
                        className="hover:text-destructive"
                        onClick={() => {
                          setAligning(null)
                          edit(
                            changeAppearances(one.id, (current) => ({
                              ...current,
                              default:
                                current.default === appearance.id
                                  ? current.reference
                                  : current.default,
                              appearances: current.appearances.filter(
                                ({ id }) => id !== appearance.id,
                              ),
                            })),
                          )
                        }}
                      />
                    </>
                  )}
                </div>
              )
            })}
          </PanelGroup>
        ))}
        {aligned && (
          <PanelGroup title="Line up">
            <div className="flex gap-1 px-1">
              {([0, 1] as const).map((axis) => (
                <NumberField
                  key={axis}
                  label={axis === 0 ? 'X' : 'Y'}
                  prefix={axis === 0 ? 'X' : 'Y'}
                  value={aligned.offset[axis]}
                  step={1}
                  className="flex-1"
                  onChange={(value) =>
                    shift(
                      axis === 0 ? [aligned.offset[0] - value, 0] : [0, value - aligned.offset[1]],
                    )
                  }
                />
              ))}
            </div>
          </PanelGroup>
        )}
      </StepPanel>
    </>
  )
}
