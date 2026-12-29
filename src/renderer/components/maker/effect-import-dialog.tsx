import { useEffect, useState } from 'react'
import { useAtomSet } from '@effect/atom-react'
import { Check, FolderOpen, Loader2, Search } from 'lucide-react'
import type { MakerFoundEffect } from '@wallpaperx/contracts/maker'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { isElectronRenderer } from '@/lib/platform'
import { rpcMutation } from '@/lib/rpc'

const chooseFolderAtom = rpcMutation('window.choosePath')

interface EffectImportDialogProps {
  /** Finds effects in a folder, or without one in the installed Workshop items. */
  find: (folder?: string) => Promise<MakerFoundEffect[] | string>
  /** Imports one; resolves to why it could not, or null. */
  onImport: (effect: MakerFoundEffect) => Promise<string | null>
  onClose: () => void
}

/** Picks effects to import, from Workshop items on this computer or any folder. */
export function EffectImportDialog({ find, onImport, onClose }: EffectImportDialogProps) {
  const [folder, setFolder] = useState<string>()
  const [found, setFound] = useState<MakerFoundEffect[] | null>(null)
  const [query, setQuery] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [imported, setImported] = useState<string[]>([])
  const chooseFolder = useAtomSet(chooseFolderAtom, { mode: 'promise' })

  const look = async (next?: string) => {
    setFolder(next)
    setFound(null)
    setError(null)
    const result = await find(next)
    if (typeof result === 'string') setError(result)
    setFound(typeof result === 'string' ? [] : result)
  }
  useEffect(() => {
    void look()
    // Only as it opens; after that the user picks where to look
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const shown = found?.filter(({ name, from }) =>
    words.every((word) => `${name} ${from}`.toLowerCase().includes(word)),
  )

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Import effects</DialogTitle>
          <DialogDescription>
            {folder
              ? `Effects in ${folder}`
              : 'Effects in the Workshop items Steam has downloaded to this computer'}
          </DialogDescription>
        </DialogHeader>
        <div className="flex gap-2">
          <div className="relative flex-1">
            <Search
              className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2"
              aria-hidden
            />
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search"
              aria-label="Search effects to import"
              className="pl-8"
            />
          </div>
          <Button
            variant="outline"
            disabled={!isElectronRenderer()}
            onClick={async () => {
              const { path } = await chooseFolder({})
              if (path) await look(path)
            }}
          >
            <FolderOpen />
            Choose folder…
          </Button>
        </div>
        {error && (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        )}
        <div className="scrollbar-styled -mx-2 flex h-72 flex-col overflow-y-auto px-2">
          {!shown && <Loader2 aria-label="Looking for effects" className="m-auto animate-spin" />}
          {shown?.length === 0 && (
            <p className="text-muted-foreground m-auto max-w-72 text-center text-sm">
              {found?.length
                ? 'No effects match'
                : folder
                  ? 'No effect.json in that folder'
                  : 'No effects yet. Subscribe to one in the Workshop, or choose a folder'}
            </p>
          )}
          {shown?.map((effect) => (
            <Button
              key={effect.path}
              variant="ghost"
              className="h-auto justify-start py-1.5"
              title={effect.path}
              disabled={busy !== null}
              onClick={async () => {
                setBusy(effect.path)
                setError(null)
                const failure = await onImport(effect)
                setBusy(null)
                setError(failure)
                if (!failure) setImported((paths) => [...paths, effect.path])
              }}
            >
              <span className="min-w-0 flex-1 text-left">
                <span className="block truncate">{effect.name}</span>
                <span className="text-muted-foreground block truncate text-xs font-normal">
                  {effect.from}
                </span>
              </span>
              {busy === effect.path && <Loader2 className="animate-spin" />}
              {imported.includes(effect.path) && <Check aria-label="Imported" />}
            </Button>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  )
}
