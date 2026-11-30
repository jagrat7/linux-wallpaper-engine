import { useMutation, useQuery } from '@tanstack/react-query'
import { FolderPlus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { rpcMutation, rpcQuery } from '@/lib/rpc'
import { ProviderEntryList } from './provider-entry-list'
import { useProviderListMutation } from '@/hooks/use-provider-list-mutation'

/** The folders the local provider reads in place; adding one opens the system folder picker. */
export function LocalFolderList({ problem }: { problem?: string }) {
  const { data: settings } = useQuery(rpcQuery('settings.get'))
  const chooseFolder = useMutation(rpcMutation('window.chooseFolder'))
  const { mutation, error } = useProviderListMutation()
  const folders = settings?.localFolders ?? []

  const add = async () => {
    const { path } = await chooseFolder.mutateAsync()
    if (path) mutation.mutate({ provider: 'local', action: { kind: 'add-folder', path } })
  }

  return (
    <ProviderEntryList
      label="Folders"
      entries={folders}
      empty="No folders yet"
      pending={mutation.isPending}
      onRemove={(path) =>
        mutation.mutate({ provider: 'local', action: { kind: 'remove-folder', path } })
      }
      add={
        <Button
          variant="outline"
          size="sm"
          className="bg-transparent"
          disabled={mutation.isPending || chooseFolder.isPending}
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
