import { useAtom, useAtomValue } from '@effect/atom-react'
import { FolderPlus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { dataOf, rpcMutation, rpcQuery } from '@/lib/rpc'
import { ProviderEntryList } from './provider-entry-list'
import { useProviderListMutation } from '@/hooks/use-provider-list-mutation'

const chooseFolderAtom = rpcMutation('window.chooseFolder')

/** The folders the local provider reads in place; adding one opens the system folder picker. */
export function LocalFolderList({ problem }: { problem?: string }) {
  const settings = useAtomValue(rpcQuery('settings.get'), dataOf)
  const [choosing, chooseFolder] = useAtom(chooseFolderAtom, { mode: 'promise' })
  const { mutate, pending, error } = useProviderListMutation()
  const folders = settings?.localFolders ?? []

  const add = async () => {
    const { path } = await chooseFolder()
    if (path) mutate({ provider: 'local', action: { kind: 'add-folder', path } })
  }

  return (
    <ProviderEntryList
      label="Folders"
      entries={folders}
      empty="No folders yet"
      pending={pending}
      onRemove={(path) => mutate({ provider: 'local', action: { kind: 'remove-folder', path } })}
      add={
        <Button
          variant="outline"
          size="sm"
          className="bg-transparent"
          disabled={pending || choosing.waiting}
          onClick={() => void add()}
        >
          <FolderPlus />
          Add folder
        </Button>
      }
      error={error}
      note={folders.length > 0 ? problem : undefined}
    />
  )
}
