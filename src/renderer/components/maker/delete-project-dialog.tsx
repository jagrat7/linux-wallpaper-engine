import { useState } from 'react'
import type { MakerProject } from '@wallpaperx/contracts/maker'
import { ErrorMessage } from '@/components/error-message'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { LoadingButton } from '@/components/loading-button'
import { call, refetch, registry, run } from '@/lib/rpc'

interface DeleteProjectDialogProps {
  /** The project to delete; the dialog is open while one is set. */
  project: MakerProject | null
  onClose: () => void
  onDeleted?: () => void
}

/** Asks before deleting a maker project's folder, which cannot be undone. */
export function DeleteProjectDialog({ project, onClose, onDeleted }: DeleteProjectDialogProps) {
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const confirm = async () => {
    if (!project) return
    setError(null)
    setDeleting(true)
    const result = await run(call('maker.mutate', { kind: 'delete', id: project.id })).catch(
      () => ({ success: false as const, error: 'The project could not be deleted' }),
    )
    setDeleting(false)
    if (!result.success) {
      setError(result.error)
      return
    }
    // Away first, so the editor never shows the project as gone on the way out
    onClose()
    onDeleted?.()
    await run(refetch(registry, ['maker.snapshot']))
  }

  return (
    <AlertDialog
      open={project !== null}
      onOpenChange={(open) => {
        if (open) return
        setError(null)
        onClose()
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete “{project?.document.title}”?</AlertDialogTitle>
          <AlertDialogDescription>
            Its folder, pictures and effects are removed from disk.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <ErrorMessage
          message={error}
          setMessage={setError}
          autoDismissTimeout={0}
          className="bg-destructive/10 mb-0"
        />
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <LoadingButton
            type="button"
            variant="destructive"
            isLoading={deleting}
            loadingText="Deleting..."
            onClick={() => void confirm()}
          >
            Delete
          </LoadingButton>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
