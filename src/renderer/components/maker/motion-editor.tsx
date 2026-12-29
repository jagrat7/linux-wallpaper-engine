import { Workflow } from 'lucide-react'
import { useState } from 'react'
import { useAtomValue } from '@effect/atom-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import type { MakerChange } from '@/hooks/use-maker-editor'
import { type ModelLayer, motionOf } from '@/lib/maker-motion'
import { dataOf, rpcQuery } from '@/lib/rpc'
import { MotionPanel } from './motion-panel'

export interface MotionEditorProps {
  layer: ModelLayer
  change: MakerChange
}

/** Opens a 3D model's state machines, blends, markers and root bone in a dialog. */
export function MotionEditor({ layer, change }: MotionEditorProps) {
  const [open, setOpen] = useState(false)
  const count = motionOf(layer).machines.length + motionOf(layer).blends.length
  const canPlay = useAtomValue(rpcQuery('maker.snapshot'), dataOf)?.canPlayMotion ?? false
  if (!canPlay || !layer.rig || layer.rig.clips.length === 0) return null
  return (
    <>
      <Button size="xs" variant="outline" className="w-full" onClick={() => setOpen(true)}>
        <Workflow />
        State machines and blends{count > 0 && ` · ${count}`}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="flex h-[85vh] max-h-[85vh] flex-col gap-3 sm:max-w-[min(1180px,calc(100vw-2rem))]">
          <DialogHeader>
            <DialogTitle>Motion of {layer.name}</DialogTitle>
            <DialogDescription>
              States play animations; scripts ask for the next one by its target
            </DialogDescription>
          </DialogHeader>
          {open && <MotionPanel layer={layer} change={change} />}
        </DialogContent>
      </Dialog>
    </>
  )
}
