import { invert, multiply } from '@wallpaperx/puppet/matrix'
import { poseModel } from '@wallpaperx/puppet/pose'
import { boneId, restSkeleton } from '@wallpaperx/puppet/skeleton'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { changeBone, editBody, setReference } from '@/lib/puppet-edit'
import { InspectorRow } from '../inspector-row'
import { ValueSlider } from '../value-slider'
import { BoneList, drawBones } from './bones'
import { onParent, usePoseTool, type PoseTool } from './use-pose-tool'
import { PuppetViewport } from './puppet-viewport'
import { ToolButtons } from './tool-buttons'
import { StepPanel } from './step-panel'
import { PanelGroup } from './panel-group'
import type { StepProps } from './puppet-editor'

/** Puts the parts of a character sheet where they belong. Every motion starts from here. */
export function PoseStep({ editing, picture, bone, onBone }: StepProps) {
  const { source, edit, model } = editing
  const body = source.puppet
  const [mode, setMode] = useState<PoseTool>('move')
  const rest = restSkeleton(body)
  const index = body.bones.findIndex((one, at) => boneId(one, at) === bone)
  const tool = usePoseTool({
    mode,
    world: rest.world,
    picked: index,
    pickedController: -1,
    onPick: (at) => onBone(boneId(body.bones[at], at)),
    onPose: (at, matrix) => {
      const parent = rest.parents[at]
      const local = onParent(matrix, parent < 0 ? null : rest.world[parent])
      const id = boneId(body.bones[at], at)
      edit(setReference(id, multiply(invert(rest.bindLocal[at]), local)), `pose${id}`)
    },
    settle: editing.settle,
  })
  const posed = body.referencepose ?? []

  return (
    <>
      <PuppetViewport
        label="Pose"
        picture={picture}
        model={model}
        pose={poseModel(model)}
        tool={tool}
        overlay={(context, lens) =>
          drawBones(context, lens, { world: rest.world, parents: rest.parents, picked: index })
        }
      />
      <StepPanel hint="Drag the parts of a character sheet to where they belong. Motions start from this pose.">
        <ToolButtons mode={mode} onMode={setMode} />
        <PanelGroup
          title="Bones"
          action={
            <Button
              size="xs"
              variant="ghost"
              disabled={posed.length === 0}
              onClick={() => edit(editBody((current) => ({ ...current, referencepose: [] })))}
            >
              Reset all
            </Button>
          }
        >
          <BoneList body={body} picked={bone} onPick={onBone} />
        </PanelGroup>
        {bone !== null && index >= 0 && (
          <PanelGroup
            title={body.bones[index].name || 'Bone'}
            action={
              <Button
                size="xs"
                variant="ghost"
                disabled={!posed.some(({ id }) => id === bone)}
                onClick={() => edit(setReference(bone, null))}
              >
                Reset
              </Button>
            }
          >
            <InspectorRow label="In front">
              {(labelId) => (
                <ValueSlider
                  min={-1000}
                  max={1000}
                  step={10}
                  value={body.bones[index].priorityoffset ?? 0}
                  labelledBy={labelId}
                  onChange={(priorityoffset) =>
                    edit(
                      changeBone(bone, { priorityoffset: Math.round(priorityoffset) }),
                      `front${bone}`,
                    )
                  }
                />
              )}
            </InspectorRow>
          </PanelGroup>
        )}
      </StepPanel>
    </>
  )
}
