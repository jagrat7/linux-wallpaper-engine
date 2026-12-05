import { useRef, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { ArrowLeft, Loader2, MoreVertical, Trash2 } from 'lucide-react'
import {
  MAKER_IMAGE_TYPES,
  type MakerLayerKind,
  type MakerProject,
  type MakerSnapshot,
} from '@wallpaperx/contracts/maker'
import { ErrorMessage } from '@/components/error-message'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { useGlass } from '@/hooks/use-glass'
import { useMakerEditor } from '@/hooks/use-maker-editor'
import { addParticleLayer, addTextLayer, layerLabel, pickImage } from '@/lib/maker'
import { rpcCall } from '@/lib/rpc'
import { cn } from '@/lib/utils'
import { ApplyProjectButton } from './apply-project-button'
import { DeleteProjectDialog } from './delete-project-dialog'
import { EffectsPanel } from './effects-panel'
import { LAYER_ICONS } from './layer-icons'
import { LayerInspector } from './layer-inspector'
import { LayerList } from './layer-list'
import { MakerPreview } from './maker-preview'
import { SaveStatus } from './save-status'

/**
 * The editor for one project: its layers on the left, the live preview in the middle, and the
 * selected layer's settings and effects on the right. Edits save on their own.
 */
export function MakerEditor({
  project,
  snapshot,
}: {
  project: MakerProject
  snapshot: MakerSnapshot
}) {
  const navigate = useNavigate()
  const glass = useGlass()
  const editor = useMakerEditor(project)
  const { document, change } = editor
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [addingImage, setAddingImage] = useState(false)
  const imageInput = useRef<HTMLInputElement>(null)

  // The picked layer, else the top one
  const selected =
    document.layers.find((layer) => layer.id === selectedId) ?? document.layers.at(-1) ?? null
  const SelectedIcon = LAYER_ICONS[selected?.kind ?? 'image']
  const hasAssets = snapshot.assetsDir !== null
  // What the title field shows while it is being typed in, even when emptied
  const [titleDraft, setTitleDraft] = useState<string | null>(null)

  const addImage = async (file: File) => {
    setMessage(null)
    setAddingImage(true)
    try {
      const picked = await pickImage(file)
      // The service adds the layer to the document on disk, so every edit must be there first
      await editor.flush()
      const result = await rpcCall('maker.mutate', {
        kind: 'addImage',
        id: project.id,
        image: picked.image,
      })
      if (!result.success || !result.project) {
        setMessage(result.success ? 'The image could not be added' : result.error)
        return
      }
      editor.replace(result.project.document)
      setSelectedId(result.project.document.layers.at(-1)?.id ?? null)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'The image could not be added')
    } finally {
      setAddingImage(false)
    }
  }

  const addLayer = (kind: MakerLayerKind) => {
    if (kind === 'image') {
      imageInput.current?.click()
      return
    }
    change((current) => {
      const next = kind === 'text' ? addTextLayer(current) : addParticleLayer(current)
      setSelectedId(next.layers.at(-1)?.id ?? null)
      return next
    })
  }

  const leave = async () => {
    await editor.flush()
    void navigate({ to: '/create' })
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 pt-4">
      <header className="flex items-center gap-2">
        <Button
          size="icon-sm"
          variant="ghost"
          onClick={() => void leave()}
          aria-label="All projects"
          title="All projects"
        >
          <ArrowLeft className="size-4" />
        </Button>
        <Input
          value={titleDraft ?? document.title}
          onChange={(event) => {
            const title = event.target.value
            setTitleDraft(title)
            // A project always has a title; an emptied field keeps the last one on disk
            if (title.trim()) change((current) => ({ ...current, title: title.trim() }))
          }}
          onBlur={() => setTitleDraft(null)}
          aria-label="Title"
          className="hover:border-input focus-visible:border-ring [field-sizing:content] h-9 w-auto max-w-md min-w-24 shrink-0 border-transparent bg-transparent px-2 text-xl font-bold shadow-none md:text-xl dark:bg-transparent"
        />
        <SaveStatus saving={editor.saving} error={editor.error} onRetry={editor.retry} />
        <div className="ml-auto flex items-center gap-1">
          <ApplyProjectButton project={project} flush={editor.flush} />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="icon-sm" variant="ghost" aria-label="More actions">
                <MoreVertical className="size-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem
                className="text-destructive hover:text-destructive"
                onClick={() => setDeleting(true)}
              >
                <Trash2 className="text-destructive size-4" />
                Delete
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>

      <ErrorMessage message={message} setMessage={setMessage} className="bg-destructive/10 mb-0" />

      <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 lg:grid-cols-[15rem_minmax(0,1fr)_21rem]">
        <aside
          className={cn('border-border bg-card flex min-h-0 flex-col rounded-xl border p-3', glass)}
        >
          <LayerList
            document={document}
            selected={selected?.id ?? null}
            onSelect={setSelectedId}
            change={change}
            onAdd={addLayer}
            canAddParticles={hasAssets}
            addingImage={addingImage}
          />
          {addingImage && (
            <p className="text-muted-foreground mt-2 flex items-center gap-1.5 text-xs">
              <Loader2 className="size-3 animate-spin" aria-hidden />
              Adding image
            </p>
          )}
        </aside>

        <div className="flex min-h-64 min-w-0">
          <MakerPreview
            project={project}
            width={document.width}
            height={document.height}
            canRender={snapshot.canRender}
            pending={editor.saving}
            onDropImage={(file) => void addImage(file)}
          />
        </div>

        <aside
          className={cn(
            'border-border bg-card scrollbar-styled min-h-0 space-y-4 overflow-y-auto rounded-xl border p-3',
            glass,
          )}
        >
          {selected && (
            <>
              <h2 className="flex min-w-0 items-center gap-2 px-1 text-sm font-semibold">
                <SelectedIcon className="text-muted-foreground size-4 shrink-0" aria-hidden />
                <span className="truncate">{layerLabel(selected)}</span>
              </h2>
              <LayerInspector document={document} layer={selected} change={change} />
              {selected.kind === 'image' && (
                <EffectsPanel layer={selected} change={change} disabled={!hasAssets} />
              )}
            </>
          )}
        </aside>
      </div>

      <input
        ref={imageInput}
        type="file"
        accept={MAKER_IMAGE_TYPES.join(',')}
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0]
          if (file) void addImage(file)
          event.target.value = ''
        }}
      />
      <DeleteProjectDialog
        project={deleting ? project : null}
        onClose={() => setDeleting(false)}
        onDeleted={() => void navigate({ to: '/create' })}
      />
    </div>
  )
}
