import { useQuery } from '@tanstack/react-query'
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { ArrowLeft, Loader2, SearchX } from 'lucide-react'
import { EmptyState } from '@/components/empty-state'
import { MakerEditor } from '@/components/maker/maker-editor'
import { Button } from '@/components/ui/button'
import { rpcQuery } from '@/lib/rpc'

interface MakerEditorSearch {
  id?: string
}

export const Route = createFileRoute('/create/editor')({
  validateSearch: (search: Record<string, unknown>): MakerEditorSearch => ({
    id: typeof search.id === 'string' ? search.id : undefined,
  }),
  component: MakerEditorPage,
})

function MakerEditorPage() {
  const { id } = Route.useSearch()
  const navigate = useNavigate()
  const { data: snapshot, isLoading } = useQuery(rpcQuery('maker.snapshot'))
  const project = snapshot?.projects.find((candidate) => candidate.id === id)

  if (isLoading) {
    return (
      <div className="flex h-full items-center justify-center">
        <Loader2 className="text-muted-foreground size-8 animate-spin" />
      </div>
    )
  }

  if (!snapshot || !project) {
    return (
      <EmptyState
        icon={SearchX}
        title="This project is gone"
        description="It may have been deleted or moved."
        action={
          <Button size="sm" variant="outline" onClick={() => void navigate({ to: '/create' })}>
            <ArrowLeft className="size-4" />
            All projects
          </Button>
        }
      />
    )
  }

  // One editor per project: its state starts from the document on disk
  return <MakerEditor key={project.id} project={project} snapshot={snapshot} />
}
