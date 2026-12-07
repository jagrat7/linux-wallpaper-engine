import { Dialog, DialogContent } from '@/components/ui/dialog'
import type { PickedImage } from '@/lib/maker'
import { NewWallpaperForm } from './new-wallpaper-form'

interface NewWallpaperDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** A picture dropped on the page before the dialog opened. */
  initial?: PickedImage | null
}

/** Starts a project from a picture: pick or drop one, name it, and open it in the editor. */
export function NewWallpaperDialog({ open, onOpenChange, initial }: NewWallpaperDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        {/* Remounts per opening, so a closed dialog forgets its picture and title */}
        {open && <NewWallpaperForm initial={initial ?? null} />}
      </DialogContent>
    </Dialog>
  )
}
