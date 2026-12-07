import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { useBlocker, useNavigate } from '@tanstack/react-router'
import { AnimatePresence, motion } from 'framer-motion'
import { useDefaultLayout, usePanelRef } from 'react-resizable-panels'
import {
  ArrowLeft,
  ChevronRight,
  Globe,
  MoreVertical,
  PanelRightClose,
  PanelRightOpen,
  Redo2,
  Trash2,
  Undo2,
} from 'lucide-react'
import {
  MAKER_IMAGE_TYPES,
  type MakerLayerKind,
  type MakerProject,
  type MakerSnapshot,
} from '@wallpaperx/contracts/maker'
import { ErrorMessage } from '@/components/error-message'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { IconButton } from '@/components/ui/icon-button'
import { Input } from '@/components/ui/input'
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable'
import { useGlass } from '@/hooks/use-glass'
import { useMakerEditor } from '@/hooks/use-maker-editor'
import { SCENE_ID, addEffect, addParticleLayer, addTextLayer, pickImage } from '@/lib/maker'
import { rpcCall } from '@/lib/rpc'
import { cn } from '@/lib/utils'
import { ApplyProjectButton } from './apply-project-button'
import { DeleteProjectDialog } from './delete-project-dialog'
import { EffectPalette } from './effect-palette'
import { LayerInspector } from './layer-inspector'
import { LayerList } from './layer-list'
import { LayerOverlay } from './layer-overlay'
import { MakerPreview } from './maker-preview'
import { SaveStatus } from './save-status'
import { SceneSettings } from './scene-settings'
import { WallpaperSettingsMenu } from './wallpaper-settings-menu'

const NEEDS_ASSETS = 'Needs Wallpaper Engine installed through Steam'
const PANEL = 'border-border bg-card min-h-0 overflow-hidden rounded-xl border'

// Typing in a field keeps the field's own undo
const TEXT_INPUTS = new Set(['text', 'number', 'search', 'email', 'url', 'tel', 'password'])
const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable ||
    target instanceof HTMLTextAreaElement ||
    (target instanceof HTMLInputElement && TEXT_INPUTS.has(target.type)))

/**
 * The editor for one project: the live preview, where layers are picked and moved, and a
 * resizable side panel with the layer list and the scene over the picked one's settings and
 * effects. Edits save on their own and can be undone.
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
  // The picture whose effect palette replaces its settings in the side panel, while it is open
  const [browsing, setBrowsing] = useState<number | null>(null)
  // Follows the side panel, which the toggle or its handle can fold away
  const [panelOpen, setPanelOpen] = useState(true)
  const sidePanel = usePanelRef()
  // The side panel keeps its width across projects and restarts
  const layout = useDefaultLayout({ id: 'maker-editor', panelIds: ['preview', 'side'] })
  // A caption just added, whose text field takes focus
  const [newText, setNewText] = useState<number | null>(null)
  // What the title field shows while it is being typed in, even when emptied
  const [titleDraft, setTitleDraft] = useState<string | null>(null)
  const imageInput = useRef<HTMLInputElement>(null)
  const inspector = useRef<HTMLDivElement>(null)
  const deleted = useRef(false)
  // Set by Escape, so leaving the title field drops what was typed
  const titleCancelled = useRef(false)

  const sceneOpen = selectedId === SCENE_ID
  // The picked layer, else the top one; none while the scene's options are shown
  const selected = sceneOpen
    ? null
    : (document.layers.find((layer) => layer.id === selectedId) ?? document.layers.at(-1) ?? null)
  const assetsMissing = snapshot.assetsDir === null ? NEEDS_ASSETS : undefined
  // An undo that takes the picture away, or picks another layer, closes its palette
  const palette = selected?.kind === 'image' && browsing === selected.id ? selected : null

  const select = (id: number) => {
    setSelectedId(id)
    setBrowsing(null)
    setNewText(null)
  }

  // Closing the palette puts focus back on the button that opened it
  const closePalette = () => {
    flushSync(() => setBrowsing(null))
    inspector.current?.querySelector<HTMLElement>('[data-effects-add]')?.focus()
  }

  // Ctrl+Z and Ctrl+Shift+Z (or Ctrl+Y) step through the edits, outside text fields
  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (!(event.ctrlKey || event.metaKey) || isTyping(event.target) || addingImage) return
    const key = event.key.toLowerCase()
    if (key === 'z' && !event.shiftKey) editor.undo()
    else if ((key === 'z' && event.shiftKey) || key === 'y') editor.redo()
    else return
    event.preventDefault()
  })
  useEffect(() => {
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  const addImage = async (file: File) => {
    setMessage(null)
    setAddingImage(true)
    try {
      const picked = await pickImage(file)
      // The service adds the layer to the document on disk, so every edit must be there first
      if (!(await editor.flush())) {
        setMessage('The latest edits aren’t saved yet, so the picture can’t be added')
        return
      }
      const result = await rpcCall('maker.mutate', {
        kind: 'addImage',
        id: project.id,
        image: picked.image,
      })
      if (!result.success || !result.project) {
        setMessage(result.success ? 'The picture could not be added' : result.error)
        return
      }
      editor.replace(result.project.document)
      select(result.project.document.layers.at(-1)?.id ?? 0)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'The picture could not be added')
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
      const id = next.layers.at(-1)?.id ?? null
      select(id ?? 0)
      if (kind === 'text') setNewText(id)
      return next
    })
  }

  // A typed title is taken on leaving the field, or the page; a project always has a title, so
  // an emptied field keeps the last one
  const commitTitle = () => {
    const title = titleDraft?.trim()
    if (!titleCancelled.current && title) {
      change((current) => (current.title === title ? current : { ...current, title }))
    }
    titleCancelled.current = false
    setTitleDraft(null)
  }

  // Leaving saves first; when the save fails, it asks before the edits are left behind
  const blocker = useBlocker({
    // A deleted project has nothing left to save
    shouldBlockFn: async () => {
      if (deleted.current) return false
      commitTitle()
      return !(await editor.flush())
    },
    enableBeforeUnload: false,
    withResolver: true,
  })

  return (
    <>
      {/* Held still while a picture is added, since the document it comes back in replaces this one */}
      <div className="flex h-full min-h-0 flex-col gap-3 pt-4" inert={addingImage}>
        <header className="flex items-center gap-2">
          <Button
            size="icon-sm"
            variant="ghost"
            onClick={() => void navigate({ to: '/create' })}
            aria-label="All projects"
            title="All projects"
          >
            <ArrowLeft className="size-4" />
          </Button>
          <Input
            value={titleDraft ?? document.title}
            onChange={(event) => setTitleDraft(event.target.value)}
            onBlur={commitTitle}
            onKeyDown={(event) => {
              if (event.key === 'Escape') titleCancelled.current = true
              if (event.key === 'Enter' || event.key === 'Escape') event.currentTarget.blur()
            }}
            aria-label="Title"
            title="Rename"
            className="hover:border-input focus-visible:border-ring [field-sizing:content] h-9 w-auto max-w-md min-w-24 shrink border-transparent bg-transparent px-2 text-xl font-bold shadow-none md:text-xl dark:bg-transparent"
          />
          <SaveStatus saving={editor.saving} error={editor.error} onRetry={editor.retry} />

          <div className="ml-auto flex shrink-0 items-center gap-1">
            <IconButton
              icon={Undo2}
              aria-label="Undo"
              title="Undo (Ctrl+Z)"
              disabled={!editor.canUndo}
              onClick={editor.undo}
            />
            <IconButton
              icon={Redo2}
              aria-label="Redo"
              title="Redo (Ctrl+Shift+Z)"
              disabled={!editor.canRedo}
              onClick={editor.redo}
            />
            <WallpaperSettingsMenu document={document} change={change} />
            <IconButton
              icon={panelOpen ? PanelRightClose : PanelRightOpen}
              aria-label="Side panel"
              title="Side panel"
              aria-pressed={panelOpen}
              onClick={() =>
                panelOpen ? sidePanel.current?.collapse() : sidePanel.current?.expand()
              }
            />
            <div className="ml-1">
              <ApplyProjectButton project={project} flush={editor.flush} />
            </div>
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

        <ErrorMessage
          message={message}
          setMessage={setMessage}
          className="bg-destructive/10 mb-0"
        />

        <ResizablePanelGroup
          orientation="horizontal"
          defaultLayout={layout.defaultLayout}
          onLayoutChanged={layout.onLayoutChanged}
          className="min-h-0 flex-1 pb-3"
        >
          <ResizablePanel id="preview" minSize="20rem" className="relative flex h-full min-w-0">
            <MakerPreview
              project={project}
              width={document.width}
              height={document.height}
              canRender={snapshot.canRender}
              pending={editor.saving}
              onDropImage={(file) => void addImage(file)}
            >
              {(busy) =>
                // Hiding the panel shows the wallpaper as it will look, with nothing drawn over it
                panelOpen && (
                  <LayerOverlay
                    document={document}
                    selected={selected}
                    onSelect={select}
                    change={change}
                    catchingUp={busy}
                  />
                )
              }
            </MakerPreview>

            <AnimatePresence>
              {editor.removed && (
                <motion.div
                  key={editor.removed.at}
                  role="status"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 8 }}
                  transition={{ duration: 0.15 }}
                  className="bg-popover text-popover-foreground absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-3 rounded-full border py-1 pr-1 pl-4 text-sm shadow-lg"
                >
                  <span className="max-w-60 truncate">Removed {editor.removed.label}</span>
                  <Button
                    size="xs"
                    variant="secondary"
                    className="rounded-full"
                    onClick={editor.undo}
                  >
                    <Undo2 />
                    Undo
                  </Button>
                </motion.div>
              )}
            </AnimatePresence>
          </ResizablePanel>

          <ResizableHandle
            withHandle
            aria-label="Resize side panel"
            className={cn('bg-transparent', panelOpen && 'mx-1.5')}
          />

          <ResizablePanel
            id="side"
            panelRef={sidePanel}
            defaultSize="22rem"
            minSize="16rem"
            maxSize="50%"
            collapsible
            groupResizeBehavior="preserve-pixel-size"
            onResize={(size) => setPanelOpen(size.inPixels > 0)}
            className="h-full"
          >
            <aside
              className="flex h-full min-h-0 flex-col gap-3"
              aria-label="Layers and settings"
              hidden={!panelOpen}
            >
              <div className={cn(PANEL, 'flex max-h-[38%] shrink-0 flex-col', glass)}>
                <LayerList
                  document={document}
                  selected={selected?.id ?? null}
                  onSelect={select}
                  change={change}
                  onAdd={addLayer}
                  particlesUnavailable={assetsMissing}
                  addingImage={addingImage}
                />
              </div>

              <button
                type="button"
                onClick={() => select(SCENE_ID)}
                aria-pressed={sceneOpen}
                className={cn(
                  PANEL,
                  'flex shrink-0 items-center gap-2 px-3 py-2.5 text-left transition-colors',
                  sceneOpen ? 'border-primary/50 bg-primary/10' : cn('hover:bg-accent/50', glass),
                )}
              >
                <Globe className="text-muted-foreground size-3.5 shrink-0" aria-hidden />
                <span className="text-muted-foreground flex-1 text-xs font-semibold tracking-wide uppercase">
                  Scene
                </span>
                <ChevronRight className="text-muted-foreground size-3.5" aria-hidden />
              </button>

              <div className={cn(PANEL, 'relative flex flex-1 flex-col', glass)}>
                {palette && (
                  <EffectPalette
                    onClose={closePalette}
                    onAdd={(effect) => {
                      change((current) => addEffect(current, palette.id, effect))
                      setBrowsing(null)
                    }}
                  />
                )}
                <div
                  ref={inspector}
                  hidden={palette !== null}
                  className="scrollbar-styled min-h-0 flex-1 overflow-y-auto p-3"
                >
                  {sceneOpen && <SceneSettings document={document} change={change} />}
                  {selected && (
                    <LayerInspector
                      key={selected.id}
                      document={document}
                      layer={selected}
                      change={change}
                      onBrowseEffects={() => setBrowsing(selected.id)}
                      effectsUnavailable={assetsMissing}
                      focusText={newText === selected.id}
                    />
                  )}
                </div>
              </div>
            </aside>
          </ResizablePanel>
        </ResizablePanelGroup>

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
        <AlertDialog
          open={blocker.status === 'blocked'}
          onOpenChange={(open) => {
            if (!open) blocker.reset?.()
          }}
        >
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Leave without saving?</AlertDialogTitle>
              <AlertDialogDescription>
                The latest edits couldn’t be saved{editor.error ? `: ${editor.error}` : ''}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel onClick={blocker.reset}>Stay</AlertDialogCancel>
              <AlertDialogAction variant="destructive" onClick={blocker.proceed}>
                Leave
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>

        <DeleteProjectDialog
          project={deleting ? project : null}
          onClose={() => setDeleting(false)}
          onDeleted={() => {
            deleted.current = true
            void navigate({ to: '/create' })
          }}
        />
      </div>
      <p role="status" className="sr-only">
        {addingImage && 'Adding picture'}
      </p>
    </>
  )
}
