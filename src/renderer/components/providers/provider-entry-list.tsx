import type { ReactNode } from 'react'
import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'

/**
 * A list a provider reads from, such as local folders or git repositories: one
 * row per entry with a remove button, then the control that adds one, and what went wrong.
 */
export function ProviderEntryList({
  label,
  entries,
  empty,
  pending,
  onRemove,
  add,
  error,
  note,
}: {
  label: string
  entries: readonly string[]
  empty: string
  pending: boolean
  onRemove: (entry: string) => void
  add: ReactNode
  error?: string
  /** Something about the list that is not this action's error, such as an unreadable repository. */
  note?: string
}) {
  return (
    <section aria-label={label} className="min-w-0 space-y-2">
      <div className="border-border divide-border divide-y rounded-lg border">
        {entries.length === 0 && <p className="text-muted-foreground px-4 py-3 text-sm">{empty}</p>}
        {entries.map((entry) => (
          <div key={entry} className="flex items-center justify-between gap-2 py-1.5 pr-2 pl-4">
            {/* Right to left, so a long path loses its start, not the folder's own name */}
            <span dir="rtl" className="min-w-0 truncate text-left font-mono text-xs" title={entry}>
              <bdi>{entry}</bdi>
            </span>
            <Button
              variant="ghost"
              size="icon"
              className="text-muted-foreground hover:text-foreground size-7 shrink-0"
              aria-label={`Remove ${entry}`}
              disabled={pending}
              onClick={() => onRemove(entry)}
            >
              <X className="size-4" />
            </Button>
          </div>
        ))}
      </div>
      {add}
      {error && <p className="text-destructive text-xs">{error}</p>}
      {note && <p className="text-warning text-xs">{note}</p>}
    </section>
  )
}
