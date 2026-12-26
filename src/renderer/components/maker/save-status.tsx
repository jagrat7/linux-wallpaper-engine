import { AlertCircle, Check, Loader2, RotateCcw } from 'lucide-react'
import { Button } from '@/components/ui/button'

/** Whether the editor's edits are on disk: saving, saved, or a failed save to retry. */
export function SaveStatus({
  saving,
  error,
  onRetry,
}: {
  saving: boolean
  error: string | null
  onRetry: () => void
}) {
  if (saving) {
    return (
      <span
        className="text-muted-foreground flex shrink-0 items-center gap-1.5 text-xs"
        role="status"
      >
        <Loader2 className="size-3.5 animate-spin" aria-hidden />
        Saving
      </span>
    )
  }
  if (error) {
    return (
      <span
        className="text-destructive flex min-w-0 items-center gap-1.5 text-xs"
        role="alert"
        title={error}
      >
        <AlertCircle className="size-3.5 shrink-0" aria-hidden />
        <span className="truncate">Not saved: {error}</span>
        <Button size="xs" variant="ghost" onClick={onRetry} className="text-destructive shrink-0">
          <RotateCcw />
          Retry
        </Button>
      </span>
    )
  }
  return (
    <span
      className="text-muted-foreground flex shrink-0 items-center gap-1.5 text-xs"
      role="status"
    >
      <Check className="size-3.5" aria-hidden />
      Saved
    </span>
  )
}
