import { useState } from 'react'
import type { MakerMotion } from '@wallpaperx/contracts/maker-motion'
import { Button } from '@/components/ui/button'
import { changeLayer } from '@/lib/maker'
import { type ModelLayer, motionOf } from '@/lib/maker-motion'
import { Blends } from './motion-blends'
import type { MotionEditorProps } from './motion-editor'
import { Machines } from './motion-machines'
import { Markers } from './motion-markers'
import { RootBone } from './motion-root-bone'

const TABS = ['States', 'Blends', 'Markers', 'Root bone'] as const

export function MotionPanel({ layer, change }: MotionEditorProps) {
  const [tab, setTab] = useState<(typeof TABS)[number]>('States')
  const motion = motionOf(layer)
  const update = (edit: (motion: MakerMotion) => MakerMotion, group?: string) =>
    change(
      (document) =>
        changeLayer(document, layer.id, (current) =>
          current.kind === 'model' ? { ...current, motion: edit(motionOf(current)) } : current,
        ),
      group ? { group: `motion:${layer.id}:${group}` } : undefined,
    )
  const shared = { layer, motion, update }
  return (
    <>
      <div role="tablist" aria-label="Motion" className="flex gap-1">
        {TABS.map((name) => (
          <Button
            key={name}
            role="tab"
            aria-selected={tab === name}
            size="xs"
            variant={tab === name ? 'secondary' : 'ghost'}
            onClick={() => setTab(name)}
          >
            {name}
          </Button>
        ))}
      </div>
      <div className="min-h-0 flex-1">
        {tab === 'States' && <Machines {...shared} />}
        {tab === 'Blends' && <Blends {...shared} />}
        {tab === 'Markers' && <Markers {...shared} />}
        {tab === 'Root bone' && <RootBone {...shared} />}
      </div>
    </>
  )
}

export interface MotionTabProps {
  layer: ModelLayer
  motion: MakerMotion
  update: (edit: (motion: MakerMotion) => MakerMotion, group?: string) => void
}
