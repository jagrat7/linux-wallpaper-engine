import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { ImagePlus, Loader2, Plus, WandSparkles } from 'lucide-react'
import type { MakerProject } from '@wallpaperx/contracts/maker'
import { EmptyState } from '@/components/empty-state'
import { ErrorMessage } from '@/components/error-message'
import { DeleteProjectDialog } from '@/components/maker/delete-project-dialog'
import { NewWallpaperDialog } from '@/components/maker/new-wallpaper-dialog'
import { ProjectCard } from '@/components/maker/project-card'
import { PageHeader } from '@/components/page-header'
import { Button } from '@/components/ui/button'
import { useGlass } from '@/hooks/use-glass'
import { useImageDrop } from '@/hooks/use-image-drop'
import { pickImage, type PickedImage } from '@/lib/maker'
import { rpcQuery } from '@/lib/rpc'
import { cn } from '@/lib/utils'

export const Route = createFileRoute('/create/')({
  component: CreatePage,
})

function CreatePage() {
  const navigate = useNavigate()
  const glass = useGlass()
  const { data: snapshot, isLoading } = useQuery(rpcQuery('maker.snapshot'))
  const [creating, setCreating] = useState<{ initial: PickedImage | null } | null>(null)
  const [deleting, setDeleting] = useState<MakerProject | null>(null)
  const [error, setError] = useState<string | null>(null)

  // A picture dropped anywhere on the page starts a new wallpaper with it
  const { dragging, dropProps } = useImageDrop((file) => {
    setError(null)
    pickImage(file).then(
      (initial) => setCreating({ initial }),
      (reason: unknown) =>
        setError(reason instanceof Error ? reason.message : 'That file could not be read'),
    )
  })

  if (isLoading) {
    return (
      <div className="flex h-full items-center justify-center">
        <Loader2 className="text-muted-foreground size-8 animate-spin" />
      </div>
    )
  }

  const projects = (snapshot?.projects ?? []).toSorted((a, b) => b.updatedAt - a.updatedAt)
  const newWallpaper = (
    <Button size="sm" onClick={() => setCreating({ initial: null })}>
      <Plus className="size-4" />
      New wallpaper
    </Button>
  )

  return (
    <div
      {...dropProps}
      className={cn(
        'relative min-h-full p-6 transition-colors',
        dragging && 'bg-primary/5 ring-primary/40 rounded-xl ring-2 ring-inset',
      )}
    >
      <PageHeader title="Create" action={projects.length > 0 && newWallpaper} />

      <ErrorMessage message={error} setMessage={setError} className="bg-destructive/10 mb-4" />

      {projects.length === 0 ? (
        <EmptyState
          icon={dragging ? ImagePlus : WandSparkles}
          title="Make your own wallpaper"
          description="Start from a picture, then layer on effects, text and particles."
          action={newWallpaper}
        />
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(15rem,1fr))] gap-4">
          {projects.map((project) => (
            <ProjectCard
              key={project.id}
              project={project}
              glassClassName={glass}
              onOpen={() => void navigate({ to: '/create/editor', search: { id: project.id } })}
              onDelete={() => setDeleting(project)}
            />
          ))}
        </div>
      )}

      <NewWallpaperDialog
        open={creating !== null}
        onOpenChange={(open) => !open && setCreating(null)}
        initial={creating?.initial}
      />
      <DeleteProjectDialog project={deleting} onClose={() => setDeleting(null)} />
    </div>
  )
}
