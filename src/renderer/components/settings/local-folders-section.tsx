import { useState, type FormEvent } from 'react'
import { FolderOpen, Plus, X } from 'lucide-react'
import { useMutation } from '@tanstack/react-query'
import type { FolderAction } from '@wallpaperx/contracts/provider'
import { SettingsSection } from '@/components/settings/settings-section'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { invalidate, rpcMutation } from '@/lib/rpc'

interface LocalFoldersSectionProps {
  /** The `localFolders` setting. */
  folders: readonly string[]
}

/**
 * The folders the local provider reads, with a path box to add one and a button
 * to remove each. A stopgap until the Providers screen's Configure dialog lists them.
 */
export function LocalFoldersSection({ folders }: LocalFoldersSectionProps) {
  const [draft, setDraft] = useState('')
  const [error, setError] = useState<string | null>(null)
  const mutation = useMutation(rpcMutation('provider.mutate'))

  const run = async (action: FolderAction) => {
    setError(null)
    try {
      const result = await mutation.mutateAsync({ provider: 'local', action })
      if (!result.success) {
        setError(result.error ?? 'The folder could not be changed')
        return false
      }
      await invalidate('settings.get')
      return true
    } catch (mutationError) {
      setError(mutationError instanceof Error ? mutationError.message : String(mutationError))
      return false
    }
  }

  const add = async (event: FormEvent) => {
    event.preventDefault()
    const folder = draft.trim()
    if (!folder) return
    if (await run({ kind: 'add-folder', path: folder })) setDraft('')
  }

  return (
    <SettingsSection
      icon={FolderOpen}
      title="Local folders"
      description="Images in these folders show in your library, read where they are"
    >
      {folders.map((folder) => (
        <div key={folder} className="flex items-center justify-between gap-2 px-4 py-3">
          <span className="truncate font-mono text-sm" title={folder}>
            {folder}
          </span>
          <Button
            variant="ghost"
            size="icon"
            className="text-muted-foreground hover:text-foreground size-7 shrink-0"
            aria-label={`Remove ${folder}`}
            title="Remove folder"
            disabled={mutation.isPending}
            onClick={() => void run({ kind: 'remove-folder', path: folder })}
          >
            <X className="size-4" />
          </Button>
        </div>
      ))}
      <form className="flex flex-col gap-1 px-4 py-3" onSubmit={add}>
        <div className="flex items-center gap-2">
          <Input
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder="~/Pictures/Wallpapers"
            aria-label="Folder path"
            aria-invalid={!!error}
          />
          <Button
            type="submit"
            variant="outline"
            disabled={!draft.trim() || mutation.isPending}
            className="shrink-0 bg-transparent"
          >
            <Plus className="size-4" />
            Add folder
          </Button>
        </div>
        {error && <p className="text-destructive text-xs">{error}</p>}
      </form>
    </SettingsSection>
  )
}
