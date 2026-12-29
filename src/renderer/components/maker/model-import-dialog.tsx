import { useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { SwitchRow } from './switch-row'

/** What a model is brought in without; see the `addModel` action. */
export interface ModelImport {
  plain?: boolean
  ownSize?: boolean
}

interface ModelImportDialogProps {
  open: boolean
  /** In a 3D scene, where a model has a size of its own. */
  space: boolean
  /** The renderer draws colors painted on a model's points. */
  canPaint: boolean
  onClose: () => void
  onChoose: (options: ModelImport) => void
}

/** Asks how to bring a puppet or 3D model in, before its file is picked. */
export function ModelImportDialog({
  open,
  space,
  canPaint,
  onClose,
  onChoose,
}: ModelImportDialogProps) {
  const [painted, setPainted] = useState(true)
  const [fits, setFits] = useState(true)
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Import a model</DialogTitle>
          <DialogDescription>
            FBX, OBJ, a Wallpaper Engine model or puppet, or a scene package. Pictures beside an FBX
            or OBJ, or inside it, come along
          </DialogDescription>
        </DialogHeader>
        {canPaint && (
          <SwitchRow label="Use its vertex colors" checked={painted} onChange={setPainted} />
        )}
        {space && <SwitchRow label="Fit it to the view" checked={fits} onChange={setFits} />}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            onClick={() =>
              onChoose({
                ...((!painted || !canPaint) && { plain: true }),
                ...(space && !fits && { ownSize: true }),
              })
            }
          >
            Choose file…
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
