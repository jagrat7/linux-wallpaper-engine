import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'

/** Asks before a link a wallpaper's author wrote opens, and shows where it leads. */
export function LinkDialog({
  url,
  onOpen,
  onClose,
}: {
  /** The link asked about; closed without one. */
  url: string | null
  onOpen: (url: string) => void
  onClose: () => void
}) {
  return (
    <AlertDialog open={url !== null} onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Open this link?</AlertDialogTitle>
          <AlertDialogDescription>
            The wallpaper’s author added it. It leads to{' '}
            <span className="text-foreground break-all">{url}</span>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction onClick={() => url && onOpen(url)}>Open</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
