import { Box } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'

interface ModelChoiceDialogProps {
  /** The models in the scene package, by their path in it; the dialog is open while set. */
  models: string[] | null
  onPick: (model: string) => void
  onClose: () => void
}

/** Asks which of a scene package's puppets and 3D models to add. */
export function ModelChoiceDialog({ models, onPick, onClose }: ModelChoiceDialogProps) {
  return (
    <Dialog open={models !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Pick a model</DialogTitle>
          <DialogDescription>This scene has more than one.</DialogDescription>
        </DialogHeader>
        <div className="scrollbar-styled -mx-2 flex max-h-80 flex-col overflow-y-auto px-2">
          {models?.map((model) => (
            <Button
              key={model}
              variant="ghost"
              className="justify-start"
              title={model}
              onClick={() => onPick(model)}
            >
              <Box />
              <span className="truncate">
                {model
                  .split('/')
                  .at(-1)
                  ?.replace(/(_puppet)?\.mdl$/i, '')}
              </span>
            </Button>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  )
}
