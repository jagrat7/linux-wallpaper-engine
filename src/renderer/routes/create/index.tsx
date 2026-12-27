import { useRef, useState } from 'react'
import { useAtomRefresh, useAtomSet, useAtomValue } from '@effect/atom-react'
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { AlertCircle, ExternalLink, ImagePlus, Loader2, Package, RotateCcw } from 'lucide-react'
import { WALLPAPER_ENGINE_APP_ID } from '@wallpaperx/contracts/app'
import { MAKER_IMAGE_TYPES, type MakerAction, type MakerProject } from '@wallpaperx/contracts/maker'
import { EmptyState } from '@/components/empty-state'
import { ErrorMessage } from '@/components/error-message'
import { DeleteProjectDialog } from '@/components/maker/delete-project-dialog'
import { NewProjectTile } from '@/components/maker/new-project-tile'
import { ProjectCard } from '@/components/maker/project-card'
import { PageHeader } from '@/components/page-header'
import { Button } from '@/components/ui/button'
import { useGlass } from '@/hooks/use-glass'
import { useImageDrop } from '@/hooks/use-image-drop'
import { pickImage } from '@/lib/maker'
import {
  call,
  dataOf,
  errorOf,
  invalidateAtom,
  isLoading,
  rpcCalls,
  rpcMutation,
  rpcQuery,
  useAtomCall,
} from '@/lib/rpc'
import { cn } from '@/lib/utils'

const snapshotQuery = rpcQuery('maker.snapshot')
const openExternalAtom = rpcMutation('window.openExternal')
// A picture dropped while another is becoming a project starts a second one
const createCalls = rpcCalls((action: Extract<MakerAction, { kind: 'create' }>) =>
  call('maker.mutate', action),
)
const STEAM_PAGE = `https://store.steampowered.com/app/${WALLPAPER_ENGINE_APP_ID}`

export const Route = createFileRoute('/create/')({
  component: CreatePage,
})

function CreatePage() {
  const navigate = useNavigate()
  const glass = useGlass()
  const result = useAtomValue(snapshotQuery)
  const reload = useAtomRefresh(snapshotQuery)
  const openExternal = useAtomSet(openExternalAtom)
  const createProject = useAtomCall(createCalls)
  const refreshProjects = useAtomSet(invalidateAtom, { mode: 'promise' })
  const snapshot = dataOf(result)
  const active = useAtomValue(rpcQuery('wallpaper.getActiveWallpaper'), dataOf) ?? []
  const [creating, setCreating] = useState(false)
  const [deleting, setDeleting] = useState<MakerProject | null>(null)
  const [error, setError] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)

  // A picture becomes a project named after its file, opened straight in the editor
  const start = async (file: File) => {
    setError(null)
    try {
      const picked = await pickImage(file)
      setCreating(true)
      const created = await createProject({
        kind: 'create',
        title: picked.title || 'Untitled',
        image: picked.image,
      })
      if (!created.success || !created.project) {
        setError(created.success ? 'The wallpaper could not be created' : created.error)
        return
      }
      await refreshProjects(['maker.snapshot'])
      void navigate({ to: '/create/editor', search: { id: created.project.id } })
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The wallpaper could not be created')
    } finally {
      setCreating(false)
    }
  }

  // A picture dropped anywhere on the page starts a new wallpaper with it
  const { dragging, dropProps } = useImageDrop((file) => void start(file))
  const choose = () => input.current?.click()

  if (isLoading(result)) {
    return (
      <div className="flex h-full items-center justify-center">
        <Loader2 className="text-muted-foreground size-8 animate-spin" />
      </div>
    )
  }

  if (!snapshot) {
    return (
      <EmptyState
        icon={AlertCircle}
        title="Your wallpapers couldn’t be loaded"
        description={errorOf(result)?.message}
        action={
          <Button size="sm" variant="outline" onClick={reload}>
            <RotateCcw className="size-4" />
            Try again
          </Button>
        }
      />
    )
  }

  // Projects live in its folder and are drawn with its files, so there is nothing to make without it
  if (!snapshot.install) {
    return (
      <div className="p-6">
        <PageHeader title="Create" />
        <EmptyState
          icon={Package}
          title="Install Wallpaper Engine to make wallpapers"
          description="Create uses its effects, and saves what you make in its folder. Install it through Steam, then come back here."
          action={
            <div className="flex gap-2">
              <Button size="sm" onClick={() => openExternal({ url: STEAM_PAGE })}>
                Open Steam page
                <ExternalLink className="size-4" />
              </Button>
              <Button size="sm" variant="outline" onClick={reload}>
                <RotateCcw className="size-4" />
                Check again
              </Button>
            </div>
          }
        />
      </div>
    )
  }

  const projects = snapshot.projects.toSorted((a, b) => b.updatedAt - a.updatedAt)
  const onDesktop = new Set(active.map((entry) => entry.wallpaper.backgroundId))

  return (
    <div
      {...dropProps}
      className={cn(
        'relative min-h-full p-6 transition-colors',
        dragging && 'bg-primary/5 ring-primary/40 rounded-xl ring-2 ring-inset',
      )}
    >
      <PageHeader title="Create" />

      <ErrorMessage message={error} setMessage={setError} className="bg-destructive/10 mb-4" />

      {projects.length === 0 && !creating ? (
        <EmptyState
          icon={ImagePlus}
          title="Make your own wallpaper"
          description="Start from a picture, then layer on effects, text and particles. Drop one here or choose it."
          action={
            <Button size="sm" onClick={choose}>
              <ImagePlus className="size-4" />
              Choose a picture
            </Button>
          }
        />
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(15rem,1fr))] gap-4">
          <NewProjectTile creating={creating} dragging={dragging} onClick={choose} />
          {projects.map((project) => (
            <ProjectCard
              key={project.id}
              project={project}
              onDesktop={onDesktop.has(project.path)}
              glassClassName={glass}
              onOpen={() => void navigate({ to: '/create/editor', search: { id: project.id } })}
              onDelete={() => setDeleting(project)}
            />
          ))}
        </div>
      )}

      <input
        ref={input}
        type="file"
        accept={MAKER_IMAGE_TYPES.join(',')}
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0]
          if (file) void start(file)
          event.target.value = ''
        }}
      />
      <DeleteProjectDialog project={deleting} onClose={() => setDeleting(null)} />
    </div>
  )
}
