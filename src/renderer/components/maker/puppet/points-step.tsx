import { useState } from 'react'
import { Trash2 } from 'lucide-react'
import { multiply, placed } from '@wallpaperx/puppet/matrix'
import { poseModel } from '@wallpaperx/puppet/pose'
import { anglesOf, boneId, restSkeleton } from '@wallpaperx/puppet/skeleton'
import { IconButton } from '@/components/ui/icon-button'
import { addAttachment, editBody } from '@/lib/puppet-edit'
import { InspectorRow } from '../inspector-row'
import { NameField } from '../name-field'
import { NumberField } from '../number-field'
import { ValueSlider } from '../value-slider'
import { BoneList, drawBones, nearest, placeOf } from './bones'
import { PickList } from './pick-list'
import { PuppetViewport } from './puppet-viewport'
import { StepPanel } from './step-panel'
import { PanelGroup } from './panel-group'
import type { StepProps } from './puppet-editor'

/** Named points on the bones, for other layers of the scene to move with. */
export function PointsStep({ editing, picture, bone, onBone }: StepProps) {
  const { source, edit, model } = editing
  const body = source.puppet
  const points = body.attachments ?? []
  const [chosen, setChosen] = useState<number | null>(null)
  const rest = restSkeleton(body)
  const index = body.bones.findIndex((one, at) => boneId(one, at) === bone)
  const world = points.map(({ parent, transform }) =>
    multiply(rest.world[rest.place.get(parent) ?? 0], [...transform]),
  )
  const point = chosen === null ? undefined : points[chosen]
  const change = (edited: Partial<(typeof points)[number]> | null, together?: string) =>
    edit(
      editBody((current) => ({
        ...current,
        attachments: current.attachments?.flatMap((one, at) =>
          at !== chosen ? [one] : edited ? [{ ...one, ...edited }] : [],
        ),
      })),
      together,
    )
  const place = (x: number, y: number, angle: number) =>
    change({ transform: placed([x, y, 0], [0, 0, angle]) }, 'point')
  const [x, y, angle] = point
    ? [point.transform[12], point.transform[13], anglesOf(point.transform)[2]]
    : [0, 0, 0]

  return (
    <>
      <PuppetViewport
        label="Points"
        picture={picture}
        model={model}
        pose={poseModel(model)}
        tool={{
          cursor: 'crosshair',
          onDown: ({ at, lens }) => {
            const known = nearest(world.map(placeOf), at, lens)
            if (known >= 0) {
              setChosen(known)
              onBone(points[known].parent)
              return
            }
            const found = nearest(rest.world.map(placeOf), at, lens)
            if (found >= 0 && found !== index) {
              onBone(boneId(body.bones[found], found))
              setChosen(null)
              return
            }
            if (bone === null) return
            edit(addAttachment(bone, at))
            setChosen(points.length)
          },
        }}
        overlay={(context, lens) => {
          drawBones(context, lens, { world: rest.world, parents: rest.parents, picked: index })
          world.forEach((matrix, at) => {
            const [left, top] = lens.onCanvas(placeOf(matrix))
            context.strokeStyle = at === chosen ? '#ffd166' : 'white'
            context.lineWidth = 2
            context.beginPath()
            context.moveTo(left - 9, top)
            context.lineTo(left + 9, top)
            context.moveTo(left, top - 9)
            context.lineTo(left, top + 9)
            context.stroke()
          })
        }}
      />
      <StepPanel hint="Pick a bone, then click where the point goes. Layers can then move with the point.">
        <PanelGroup title="Bones">
          <BoneList body={body} picked={bone} onPick={onBone} />
        </PanelGroup>
        {points.length > 0 && (
          <PanelGroup title="Points">
            <PickList
              label="Points"
              picked={chosen}
              onPick={(at) => {
                setChosen(at)
                onBone(points[at].parent)
              }}
              rows={points.map(({ name }, id) => ({ id, name }))}
            />
          </PanelGroup>
        )}
        {point && (
          <PanelGroup
            title={point.name}
            action={
              <IconButton
                icon={Trash2}
                size="sm"
                aria-label="Remove point"
                title="Remove"
                className="hover:text-destructive"
                onClick={() => {
                  change(null)
                  setChosen(null)
                }}
              />
            }
          >
            <InspectorRow label="Name">
              {() => (
                <NameField
                  label="Point name"
                  text={point.name}
                  onRename={(name) => {
                    // Layers find a point by its name, so no two share one
                    if (!points.some((one) => one.name === name)) change({ name })
                  }}
                />
              )}
            </InspectorRow>
            <InspectorRow label="Place">
              {() => (
                <div className="flex w-full gap-1">
                  <NumberField
                    label="X"
                    prefix="X"
                    value={x}
                    className="flex-1"
                    onChange={(next) => place(next, y, angle)}
                  />
                  <NumberField
                    label="Y"
                    prefix="Y"
                    value={y}
                    className="flex-1"
                    onChange={(next) => place(x, next, angle)}
                  />
                </div>
              )}
            </InspectorRow>
            <InspectorRow label="Angle">
              {(labelId) => (
                <ValueSlider
                  min={-180}
                  max={180}
                  step={1}
                  suffix="°"
                  value={Math.round((angle * 180) / Math.PI)}
                  labelledBy={labelId}
                  onChange={(degrees) => place(x, y, (degrees * Math.PI) / 180)}
                />
              )}
            </InspectorRow>
          </PanelGroup>
        )}
      </StepPanel>
    </>
  )
}
