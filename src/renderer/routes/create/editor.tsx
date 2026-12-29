import { useAtomRefresh, useAtomValue } from '@effect/atom-react'
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { AlertCircle, ArrowLeft, Loader2, RotateCcw, SearchX } from 'lucide-react'
import { EmptyState } from '@/components/empty-state'
import { MakerEditor } from '@/components/maker/maker-editor'
import { MediaEditor } from '@/components/maker/media-editor'
import { Button } from '@/components/ui/button'
import { dataOf, errorOf, isLoading, rpcQuery } from '@/lib/rpc'

const snapshotQuery = rpcQuery('maker.snapshot')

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
  const result = useAtomValue(snapshotQuery)
  const reload = useAtomRefresh(snapshotQuery)
  const snapshot = dataOf(result)
  const project = snapshot?.projects.find((candidate) => candidate.id === id)
  const back = (
    <Button size="sm" variant="outline" onClick={() => void navigate({ to: '/create' })}>
      <ArrowLeft className="size-4" />
      All projects
    </Button>
  )

  if (isLoading(result)) {
    return (
      <div className="flex h-full items-center justify-center">
        <Loader2 className="text-muted-foreground size-8 animate-spin" />
      </div>
    )
  }

  // A failed refetch keeps the project open on the data already loaded
  if (!snapshot) {
    return (
      <EmptyState
        icon={AlertCircle}
        title="This project couldn’t be loaded"
        description={errorOf(result)?.message}
        action={
          <div className="flex gap-2">
            {back}
            <Button size="sm" onClick={reload}>
              <RotateCcw className="size-4" />
              Try again
            </Button>
          </div>
        }
      />
    )
  }

  if (!project) {
    return (
      <EmptyState
        icon={SearchX}
        title="This project is gone"
        description="It may have been deleted or moved."
        action={back}
      />
    )
  }

  // One editor per project: its state starts from the document on disk
  if (project.document.media) {
    return <MediaEditor key={project.id} project={project} snapshot={snapshot} />
  }
  return <MakerEditor key={project.id} project={project} snapshot={snapshot} />
}
