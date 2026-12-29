import { useState } from 'react'
import { Combine, Scissors, Trash2 } from 'lucide-react'
import { autoWeights, buildMesh, MESH_OPTIONS } from '@wallpaperx/puppet/mesh'

import { Button } from '@/components/ui/button'
import {
  addVertex,
  cutVertices,
  editBody,
  faceAt,
  joinVertices,
  moveVertices,
  removeVertices,
  slideVertices,
  type Point,
} from '@/lib/puppet-edit'
import { SwitchRow } from '../switch-row'
import { InspectorRow } from '../inspector-row'
import { ValueSlider } from '../value-slider'
import { nearest } from './bones'
import { restPose } from './rest-pose'
import { useVertexTool } from './use-vertex-tool'
import { PuppetViewport } from './puppet-viewport'
import { StepPanel } from './step-panel'
import { PanelGroup } from './panel-group'
import type { StepProps } from './puppet-editor'

/** The triangles that bend the picture: made from what is drawn on it, then changed by hand. */
export function MeshStep({ editing, picture }: StepProps) {
  const { source, edit } = editing
  const body = source.puppet
  const [options, setOptions] = useState(MESH_OPTIONS)
  const [bends, setBends] = useState(false)
  const size: Point = [picture.width, picture.height]
  const build = (change: Partial<typeof options>) => {
    const next = { ...options, ...change }
    setOptions(next)
    vertices.pick(new Set())
    edit(
      editBody((current) => {
        const mesh = buildMesh(picture, next)
        if (mesh.faces.length === 0) return current
        // What was made for the points of the old mesh goes with them
        return autoWeights({
          ...current,
          ...mesh,
          blendshapes: [],
          expressions: [],
          clippingmasks: [],
          appearancegroups: [],
        })
      }),
      'mesh',
    )
  }
  const vertices = useVertexTool({
    body,
    edit: (picked, by) =>
      edit(bends ? moveVertices(picked, by) : slideVertices(picked, by, size), 'move'),
    settle: editing.settle,
    onDoubleClick: ({ at, lens }) => {
      const places = body.vertices.map(({ position }): Point => [position[0], position[1]])
      if (nearest(places, at, lens) < 0 && faceAt(body, at)) edit(addVertex(at))
    },
  })
  const { picked } = vertices
  const act = (change: Parameters<typeof edit>[0]) => {
    edit(change)
    vertices.pick(new Set())
  }

  return (
    <>
      <PuppetViewport
        label="Mesh"
        picture={picture}
        model={editing.model}
        pose={restPose(editing)}
        tool={vertices.tool}
        overlay={vertices.draw}
      />
      <StepPanel hint="Drag points to move them, or across them to pick several. Double-click inside a triangle to add a point.">
        <PanelGroup title="From the picture">
          <InspectorRow label="Detail">
            {(labelId) => (
              <ValueSlider
                min={8}
                max={80}
                step={1}
                floor={2}
                ceiling={100}
                value={options.detail}
                labelledBy={labelId}
                onChange={(detail) => build({ detail })}
              />
            )}
          </InspectorRow>
          <InspectorRow label="Padding">
            {(labelId) => (
              <ValueSlider
                min={0}
                max={64}
                step={1}
                floor={0}
                ceiling={256}
                suffix="px"
                value={options.padding}
                labelledBy={labelId}
                onChange={(padding) => build({ padding })}
              />
            )}
          </InspectorRow>
          <SwitchRow label="Holes" checked={options.holes} onChange={(holes) => build({ holes })} />
        </PanelGroup>
        <PanelGroup title={picked.size > 0 ? `${picked.size} points` : 'Points'}>
          <SwitchRow label="Bend picture" checked={bends} onChange={setBends} />
          <div className="flex flex-wrap gap-1 px-1 pt-1">
            <Button
              size="xs"
              variant="outline"
              disabled={picked.size !== 3}
              onClick={() => act(joinVertices(picked))}
            >
              <Combine />
              Join
            </Button>
            <Button
              size="xs"
              variant="outline"
              disabled={picked.size < 3}
              onClick={() => act(cutVertices(picked))}
            >
              <Scissors />
              Cut off
            </Button>
            <Button
              size="xs"
              variant="outline"
              disabled={picked.size === 0}
              onClick={() => act(removeVertices(picked))}
            >
              <Trash2 />
              Remove
            </Button>
          </div>
        </PanelGroup>
        <p className="text-muted-foreground px-1 text-xs tabular-nums">
          {body.vertices.length} points, {body.faces.length} triangles
        </p>
      </StepPanel>
    </>
  )
}
