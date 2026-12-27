import { use, useRef, useState } from 'react'
import { Plus } from 'lucide-react'
import type { MakerAction } from '@wallpaperx/contracts/maker'
import { Button } from '@/components/ui/button'
import { MediaContext } from '@/hooks/use-media-import'

/** Picks a file, copies it into the project and tells its place there. */
export function ImportButton({
  label,
  target,
  accept,
  onImport,
}: {
  label: string
  target: Extract<MakerAction, { kind: 'addFile' }>['target']
  /** The file endings it takes. */
  accept: readonly string[]
  onImport: (file: string) => void
}) {
  const { importFile } = use(MediaContext)
  const input = useRef<HTMLInputElement>(null)
  const [importing, setImporting] = useState(false)
  return (
    <>
      <Button size="xs" variant="ghost" disabled={importing} onClick={() => input.current?.click()}>
        <Plus /> {importing ? 'Adding…' : label}
      </Button>
      <input
        ref={input}
        type="file"
        accept={accept.join(',')}
        className="hidden"
        onChange={async (event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (!file) return
          setImporting(true)
          const added = await importFile(file, target).finally(() => setImporting(false))
          if (added) onImport(added)
        }}
      />
    </>
  )
}
