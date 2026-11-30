import { useState, type FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { rpcQuery } from '@/lib/rpc'
import { ProviderEntryList } from './provider-entry-list'
import { useProviderListMutation } from '@/hooks/use-provider-list-mutation'

/** The git repositories the git remote browses, by `owner/name`; a github.com address works too. */
export function GitRepositoryList() {
  const { data: settings } = useQuery(rpcQuery('settings.get'))
  const { data: status, error: statusError } = useQuery(
    rpcQuery('remote.status', { remote: 'git' }),
  )
  const { mutation, error } = useProviderListMutation()
  const [draft, setDraft] = useState('')
  const repositories = settings?.gitRepositories ?? []

  const add = (event: FormEvent) => {
    event.preventDefault()
    const slug = draft.trim()
    if (!slug) return
    mutation.mutate(
      { provider: 'git', action: { kind: 'add-repository', slug } },
      { onSuccess: (result) => result.success && setDraft('') },
    )
  }

  return (
    <ProviderEntryList
      label="Repositories"
      entries={repositories.map((repository) => repository.slug)}
      empty="No repositories yet"
      pending={mutation.isPending}
      onRemove={(slug) =>
        mutation.mutate({ provider: 'git', action: { kind: 'remove-repository', slug } })
      }
      add={
        <form className="flex items-center gap-2" onSubmit={add}>
          <Input
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder="owner/name or GitHub URL"
            aria-label="Repository"
            aria-invalid={!!error}
            className="h-8 text-sm"
          />
          <Button
            type="submit"
            variant="outline"
            size="sm"
            className="bg-transparent"
            disabled={!draft.trim() || mutation.isPending}
          >
            <Plus />
            Add
          </Button>
        </form>
      }
      error={error}
      // An unreadable repository is named here even while the others still browse
      note={repositories.length > 0 ? (status?.message ?? statusError?.message) : undefined}
    />
  )
}
