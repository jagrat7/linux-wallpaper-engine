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
import { Input } from '@/components/ui/input'

interface NewEffectDialogProps {
  /** Makes it; resolves to why it could not, or null. */
  onCreate: (name: string) => Promise<string | null>
  onClose: () => void
}

/** Names a new effect, which starts out leaving the picture as it is. */
export function NewEffectDialog({ onCreate, onClose }: NewEffectDialogProps) {
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <form
          className="contents"
          onSubmit={async (event) => {
            event.preventDefault()
            setBusy(true)
            setError(await onCreate(name.trim()))
            setBusy(false)
          }}
        >
          <DialogHeader>
            <DialogTitle>New effect</DialogTitle>
            <DialogDescription>
              Starts from an empty effect you write the shaders of. To change one that comes with
              Wallpaper Engine, add it and choose Edit a copy.
            </DialogDescription>
          </DialogHeader>
          <Input
            autoFocus
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Name"
            aria-label="Name"
          />
          {error && (
            <p role="alert" className="text-destructive text-sm">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || !name.trim()}>
              Create
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
