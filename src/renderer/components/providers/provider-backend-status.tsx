import { Check, Terminal, X } from 'lucide-react'
import type { ProviderBackend } from '@wallpaperx/contracts/provider'

/** A backend a provider needs, and whether it is installed. */
export function ProviderBackendStatus({ entry }: { entry: ProviderBackend }) {
  if (!entry.backend) {
    return (
      <span className="flex items-center gap-1.5">
        <Terminal className="size-4" />
        Image backend
      </span>
    )
  }
  return (
    <span className="flex items-center gap-1.5">
      <Terminal className="size-4" />
      <code className="font-mono text-xs">{entry.backend.label}</code>
      {entry.installed ? (
        <Check className="text-success size-4" aria-label="installed" />
      ) : (
        <X className="text-destructive size-4" aria-label="missing" />
      )}
    </span>
  )
}
