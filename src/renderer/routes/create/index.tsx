import { useRef, useState } from 'react'
import { useAtomRefresh, useAtomSet, useAtomValue } from '@effect/atom-react'
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import {
  AlertCircle,
  BookOpen,
  ExternalLink,
  FolderOpen,
  ImagePlus,
  Loader2,
  Package,
  PanelsTopLeft,
  RotateCcw,
} from 'lucide-react'
import { WALLPAPER_ENGINE_APP_ID } from '@wallpaperx/contracts/app'
import {
  MAKER_LAYER_IMAGES,
  MAKER_PHOTOSHOP_EXTENSIONS,
  type MakerProject,
} from '@wallpaperx/contracts/maker'
import { EmptyState } from '@/components/empty-state'
import { ErrorMessage } from '@/components/error-message'
import { DeleteProjectDialog } from '@/components/maker/delete-project-dialog'
import { NewProjectTile } from '@/components/maker/new-project-tile'
import { OpenWallpaperDialog } from '@/components/maker/open-wallpaper-dialog'
import { PhotoshopDialog } from '@/components/maker/photoshop-dialog'
import { ProjectCard } from '@/components/maker/project-card'
import { ProjectDialog } from '@/components/maker/project-dialog'
import { PageHeader } from '@/components/page-header'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useCreateProject } from '@/hooks/use-create-project'
import { useGlass } from '@/hooks/use-glass'
import { useImageDrop } from '@/hooks/use-image-drop'
import { isPhotoshop, usePhotoshop } from '@/hooks/use-photoshop'
import { pickImage } from '@/lib/maker'
import { dataOf, errorOf, isLoading, rpcMutation, rpcQuery } from '@/lib/rpc'
import { cn } from '@/lib/utils'

const snapshotQuery = rpcQuery('maker.snapshot')
const openExternalAtom = rpcMutation('window.openExternal')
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
  const { start: createProject, creating } = useCreateProject()
  const snapshot = dataOf(result)
  const active = useAtomValue(rpcQuery('wallpaper.getActiveWallpaper'), dataOf) ?? []
  const [dialog, setDialog] = useState<'new' | MakerProject | null>(null)
  const [opening, setOpening] = useState(false)
  const [query, setQuery] = useState('')
  const [deleting, setDeleting] = useState<MakerProject | null>(null)
  const [error, setError] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const photoshop = usePhotoshop(setError)

  // A picture becomes a project named after its file, opened straight in the editor
  const start = async (file: File) => {
    setError(null)
    if (isPhotoshop(file)) return photoshop.open(file)
    try {
      const picked = await pickImage(file)
      await createProject({
        kind: 'create',
        title: picked.title || 'Untitled',
        image: picked.image,
      })
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The wallpaper could not be created')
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
  const results = projects.filter(({ document }) =>
    document.title.toLowerCase().includes(query.trim().toLowerCase()),
  )
  const onDesktop = new Set(active.map((entry) => entry.wallpaper.backgroundId))
  const existing = (
    <Button size="sm" variant="outline" onClick={() => setOpening(true)}>
      <FolderOpen />
      Open a wallpaper
    </Button>
  )
  const template = (
    <Button size="sm" variant="outline" onClick={() => setDialog('new')}>
      <PanelsTopLeft />
      New from template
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
      <PageHeader
        title="Create"
        action={
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={() =>
                openExternal({
                  url: 'https://docs.wallpaperengine.io/en/scene/first/gettingstarted.html',
                })
              }
            >
              <BookOpen />
              Designer documentation
            </Button>
            {projects.length > 0 && existing}
            {projects.length > 0 && template}
          </div>
        }
      >
        {projects.length > 0 && (
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-sm font-medium">Recent projects</h2>
            <Input
              type="search"
              aria-label="Search projects"
              placeholder="Search projects"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              className="h-8 max-w-60"
            />
          </div>
        )}
      </PageHeader>

      <ErrorMessage message={error} setMessage={setError} className="bg-destructive/10 mb-4" />

      {projects.length === 0 && !creating ? (
        <EmptyState
          icon={ImagePlus}
          title="Make your own wallpaper"
          description="Drop a picture here or start with an empty scene. Add effects, text and particles in the editor."
          action={
            <div className="flex gap-2">
              <Button size="sm" onClick={choose}>
                <ImagePlus className="size-4" />
                Choose a picture
              </Button>
              {template}
              {existing}
            </div>
          }
        />
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(15rem,1fr))] gap-4">
          {!query.trim() && (
            <NewProjectTile creating={creating} dragging={dragging} onClick={choose} />
          )}
          {query.trim() && !results.length && (
            <p className="text-muted-foreground text-sm">No matching projects</p>
          )}
          {results.map((project) => (
            <ProjectCard
              key={project.id}
              project={project}
              onDesktop={onDesktop.has(project.path)}
              glassClassName={glass}
              onOpen={() => void navigate({ to: '/create/editor', search: { id: project.id } })}
              onCopy={() => setDialog(project)}
              onDelete={() => setDeleting(project)}
            />
          ))}
        </div>
      )}

      <input
        ref={input}
        type="file"
        accept={[...MAKER_LAYER_IMAGES, ...MAKER_PHOTOSHOP_EXTENSIONS].join(',')}
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0]
          if (file) void start(file)
          event.target.value = ''
        }}
      />
      <PhotoshopDialog
        photoshop={photoshop}
        onPick={(path, as, title) =>
          void createProject({
            kind: 'create',
            title: title || 'Untitled',
            photoshop: path,
            as,
          }).catch((reason: unknown) =>
            setError(
              reason instanceof Error ? reason.message : 'The wallpaper could not be created',
            ),
          )
        }
      />
      {dialog && (
        <ProjectDialog
          operation={dialog === 'new' ? { kind: 'new' } : { kind: 'copy', project: dialog }}
          onClose={() => setDialog(null)}
        />
      )}
      {opening && <OpenWallpaperDialog onClose={() => setOpening(false)} />}
      <DeleteProjectDialog project={deleting} onClose={() => setDeleting(null)} />
    </div>
  )
}
