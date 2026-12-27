import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { useBlocker, useNavigate } from '@tanstack/react-router'
import { useAtomSet } from '@effect/atom-react'
import { AnimatePresence, motion } from 'framer-motion'
import { useDefaultLayout, useGroupRef, usePanelRef } from 'react-resizable-panels'
import {
  ArrowLeft,
  MoreVertical,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  Redo2,
  Trash2,
  Undo2,
  KeySquare,
} from 'lucide-react'
import {
  MAKER_IMAGE_TYPES,
  MAKER_MODEL_EXTENSIONS,
  MAKER_SOUND_EXTENSIONS,
  makerLayerEffects,
  takesMakerEffects,
  type MakerAction,
  type MakerProject,
  type MakerSnapshot,
  type MakerPaint,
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
import { useMakerEditor } from '@/hooks/use-maker-editor'
import { TextureContext, useMaskPainting } from '@/hooks/use-mask-painting'
import {
  addCompositionLayer,
  addEffect,
  addLightLayer,
  addParticleLayer,
  addGroupLayer,
  addSolidLayer,
  addTextLayer,
  canHaveBones,
  layerParts,
  partReplacing,
  partTitle,
  pickImage,
  pickModel,
  pickSound,
  removeEffect,
  type LayerPart,
  type NewLayerKind,
} from '@/lib/maker'
import { call, rpcCalls, rpcMutation, useAtomCall } from '@/lib/rpc'
import { cn } from '@/lib/utils'
import { isElectronRenderer } from '@/lib/platform'
import { AddLayerMenu } from './add-layer-menu'
import { BoneContext } from './bone-context'
import { BoneOverlay } from './bone-overlay'
import { ApplyProjectButton } from './apply-project-button'
import { DeleteProjectDialog } from './delete-project-dialog'
import { EffectsPane } from './effects-pane'
import { LayerList } from './layer-list'
import { LayerOverlay } from './layer-overlay'
import { Timeline } from './timeline'
import { MakerPreview } from './maker-preview'
import { MaskPainter } from './mask-painter'
import { ModelChoiceDialog } from './model-choice-dialog'
import { SaveStatus } from './save-status'
import { SceneSettings } from './scene-settings'
import { SceneScriptEditor } from './scene-script-editor'
import { PositionPane } from './position-pane'
import { SidePanes, type SidePanesHandle } from './side-panes'
import { SectionHeading } from './section-heading'
import { HANDLE, SECTION_TITLE, SidebarSection } from './sidebar-section'
import { WallpaperSettingsMenu } from './wallpaper-settings-menu'

// Lines between the editor's bars and the side panel's sections, as in the app's own sidebar
const DIVIDER = 'border-border/65'

// Typing in a field keeps the field's own undo
const TEXT_INPUTS = new Set(['text', 'number', 'search', 'email', 'url', 'tel', 'password'])
const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable ||
    target instanceof HTMLTextAreaElement ||
    (target instanceof HTMLInputElement && TEXT_INPUTS.has(target.type)))

/** Layers made from a picked file, and the files each takes. */
const FILE_LAYERS = [
  { kind: 'image', accept: MAKER_IMAGE_TYPES.join(',') },
  { kind: 'sound', accept: MAKER_SOUND_EXTENSIONS.join(',') },
  { kind: 'model', accept: MAKER_MODEL_EXTENSIONS.join(',') },
] as const
type FileLayer = (typeof FILE_LAYERS)[number]['kind']

// The editor is inert while it adds a layer, so those calls never overlap
const addFileAtom = rpcMutation('maker.mutate')
// Each picture field imports its own, and several can be on their way at once
const importTextureCalls = rpcCalls((action: Extract<MakerAction, { kind: 'addImage' }>) =>
  call('maker.mutate', action),
)

/**
 * The editor for one project: the live preview, where layers are picked and moved, and a
 * resizable side panel docked beside it. Effects, with the settings of the row picked in the
 * layers and Add for a picture's effects, and Scene fold from their headers and drag above or
 * below each other; the layers, with rows for each one's position, own settings and effects,
 * stay below. Edits save on their own and can be undone.
 */
export function MakerEditor({
  project,
  snapshot,
}: {
  project: MakerProject
  snapshot: MakerSnapshot
}) {
  const navigate = useNavigate()
  const editor = useMakerEditor(project)
  const { document, change } = editor
  const [selectedId, setSelectedId] = useState<number | null>(null)
  // The row picked under the layer; unset, or gone after an undo, it is the layer's first
  const [pickedPart, setPickedPart] = useState<LayerPart | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [addingImage, setAddingImage] = useState(false)
  // The picture whose bones are being placed, and the picked one
  const [bones, setBones] = useState<{ layerId: number; bone: number | null } | null>(null)
  const addFileLayer = useAtomSet(addFileAtom, { mode: 'promise' })
  // A picked scene package with several models, and which they are
  const [modelChoice, setModelChoice] = useState<{ path: string; models: string[] } | null>(null)
  const importTextureFile = useAtomCall(importTextureCalls)
  // The picture whose effect palette replaces its settings in the side panel, while it is open
  const [browsing, setBrowsing] = useState<number | null>(null)
  const [timeline, setTimeline] = useState(false)
  // Follows the side panel, which the toggle or its handle can fold away
  const [panelOpen, setPanelOpen] = useState(true)
  const sidePanel = usePanelRef()
  // The side panel keeps its width, and its sections their heights, across projects and restarts
  const layout = useDefaultLayout({ id: 'maker-editor', panelIds: ['preview', 'side'] })
  // Without panel ids the sizes are kept under one name, however the panes are arranged
  const sections = useDefaultLayout({ id: 'maker-panel' })
  const sectionGroup = useGroupRef()
  // Effects, Position & size and Scene, stacked or as tabs; Layers stays under them
  const sidePanes = useRef<SidePanesHandle>(null)
  // A caption just added, whose text field takes focus
  const [newText, setNewText] = useState<number | null>(null)
  // What the title field shows while it is being typed in, even when emptied
  const [titleDraft, setTitleDraft] = useState<string | null>(null)
  // The hidden file pickers for the layers made from a file
  const fileInputs = useRef<Partial<Record<FileLayer, HTMLInputElement | null>>>({})
  const addEffectButton = useRef<HTMLButtonElement>(null)
  const sidebar = useRef<HTMLElement>(null)
  const deleted = useRef(false)
  // Set by Escape, so leaving the title field drops what was typed
  const titleCancelled = useRef(false)

  // The picked layer, else the top one
  const selected =
    document.layers.find((layer) => layer.id === selectedId) ?? document.layers.at(-1) ?? null
  // An undo that takes the layer away, or picks another layer, closes its palette
  const palette =
    selected && takesMakerEffects(selected) && browsing === selected.id ? selected : null
  // Picking another layer, or an undo that takes the picture away, puts its bones away
  const boned = bones && selected?.id === bones.layerId && canHaveBones(selected) ? selected : null
  const parts = selected ? layerParts(selected) : []
  const part = pickedPart !== null && parts.includes(pickedPart) ? pickedPart : (parts[0] ?? null)
  const addEffectUnavailable =
    selected && takesMakerEffects(selected) ? undefined : 'Effects go on pictures and captions'

  // Picking a layer again keeps its row; another layer opens on its first
  const select = (id: number, nextPart?: LayerPart) => {
    if (nextPart !== undefined || id !== selected?.id) setPickedPart(nextPart ?? null)
    setSelectedId(id)
    setBrowsing(null)
    setNewText(null)
  }

  // A row picked in the layer list, or a layer just added, shows its settings in Effects, even
  // when that section is folded
  const showEffects = () => sidePanes.current?.show('effects')
  const pick = (id: number, nextPart?: LayerPart) => {
    showEffects()
    select(id, nextPart)
  }

  const focusRow = (row: string) =>
    sidebar.current?.querySelector<HTMLElement>(`[data-part="${row}"]`)?.focus()

  // Closing the palette puts focus back on the Add that opened it
  const closePalette = () => {
    flushSync(() => setBrowsing(null))
    addEffectButton.current?.focus()
  }

  // The row that takes a removed effect's place is picked and focused
  const removeEffectFrom = (layerId: number, effectId: number) => {
    const layer = document.layers.find(({ id }) => id === layerId)
    if (!layer) return
    const next = partReplacing(layer, effectId)
    flushSync(() => {
      change((current) => removeEffect(current, layerId, effectId), {
        removed: partTitle(layer, effectId),
      })
      select(layerId, next ?? undefined)
    })
    // With no effect left, focus goes to the picture's own row
    focusRow(next === null ? String(layerId) : `${layerId}:${next}`)
  }

  const importTexture = async (
    file: File,
    target: 'texture' | MakerPaint = 'texture',
  ): Promise<string | null> => {
    setMessage(null)
    try {
      const picked = await pickImage(file)
      const result = await importTextureFile({
        kind: 'addImage',
        id: project.id,
        image: picked.image,
        target,
      })
      if (!result.success || !result.texture) {
        setMessage(result.success ? 'The picture could not be added' : result.error)
        return null
      }
      return result.texture
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'The picture could not be added')
      return null
    }
  }

  const masks = useMaskPainting({
    projectId: project.id,
    document,
    layer: selected,
    part,
    change,
    importTexture,
  })
  // A stroke just painted is an edit only once its mask is written
  const flush = async () => {
    await masks.settled()
    return editor.flush()
  }

  // Ctrl+Z and Ctrl+Shift+Z (or Ctrl+Y) step through the edits, outside text fields. While a mask
  // is painted, [ and ] resize the brush, I picks up a grey level and Escape puts the brush down
  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (isTyping(event.target) || addingImage || event.defaultPrevented) return
    if (event.target instanceof Element && event.target.closest('[role$="dialog"]')) return
    if (masks.painter && event.key === 'Escape') masks.stop()
    if (masks.painter && (event.key === '[' || event.key === ']')) {
      const { size } = masks.context.brush
      // At least a pixel, so the smallest brushes grow too
      masks.context.setBrush({
        size: event.key === ']' ? Math.max(size + 1, size * 1.2) : size / 1.2,
      })
    }
    if (!(event.ctrlKey || event.metaKey)) {
      if (masks.painter && event.key.toLowerCase() === 'i') masks.context.togglePicking()
      return
    }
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

  const addFile = (file: File, kind: FileLayer) =>
    addLayerFrom(kind === 'image' ? 'picture' : kind, async () =>
      kind === 'image'
        ? { kind: 'addImage', id: project.id, image: (await pickImage(file)).image }
        : kind === 'sound'
          ? { kind: 'addSound', id: project.id, sound: await pickSound(file) }
          : { kind: 'addModel', id: project.id, path: pickModel(file) },
    )

  // Has the service add a layer made from a file; `read` reads it, or throws an error to show
  const addLayerFrom = async (noun: string, read: () => Promise<MakerAction>) => {
    setMessage(null)
    setAddingImage(true)
    try {
      const added = await read()
      // The service adds the layer to the document on disk, so every edit must be there first
      if (!(await flush())) {
        setMessage(`The latest edits aren’t saved yet, so the ${noun} can’t be added`)
        return
      }
      const result = await addFileLayer(added)
      if (result.success && result.models && added.kind === 'addModel') {
        setModelChoice({ path: added.path, models: result.models })
        return
      }
      if (!result.success || !result.project) {
        setMessage(result.success ? `The ${noun} could not be added` : result.error)
        return
      }
      editor.replace(result.project.document)
      pick(result.project.document.layers.at(-1)?.id ?? 0)
      setMessage(result.note ?? null)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : `The ${noun} could not be added`)
    } finally {
      setAddingImage(false)
    }
  }

  const addLayer = (kind: NewLayerKind) => {
    if (kind === 'image' || kind === 'sound' || kind === 'model') {
      fileInputs.current[kind]?.click()
      return
    }
    showEffects()
    change((current) => {
      const next =
        kind === 'text'
          ? addTextLayer(current)
          : kind === 'group'
            ? addGroupLayer(current)
            : kind === 'composition'
              ? addCompositionLayer(current)
              : kind === 'solid'
                ? addSolidLayer(current)
                : kind === 'light'
                  ? addLightLayer(current)
                  : addParticleLayer(current)
      const id = next.layers.at(-1)?.id ?? null
      select(id ?? 0, 'settings')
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
      return !(await flush())
    },
    enableBeforeUnload: false,
    withResolver: true,
  })

  return (
    <TextureContext value={masks.context}>
      <BoneContext value={{ editing: boned && bones, edit: setBones }}>
        {/* Held still while a picture is added, since the document it comes back in replaces this one */}
        <div className="flex h-full min-h-0 flex-col" inert={addingImage}>
          <header className={cn('flex h-12 shrink-0 items-center gap-2 border-b px-3', DIVIDER)}>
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
              <Button
                size="sm"
                variant={timeline ? 'secondary' : 'ghost'}
                aria-pressed={timeline}
                onClick={() => {
                  editor.seek(0)
                  setTimeline(!timeline)
                }}
              >
                <KeySquare /> Timeline
              </Button>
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
              <SceneScriptEditor
                id={project.id}
                document={document}
                selected={typeof part === 'number' ? part : selected?.id}
                canTest={snapshot.canStream && snapshot.canRunEvents && isElectronRenderer()}
                change={change}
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
                <ApplyProjectButton project={project} flush={flush} />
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
            className="bg-destructive/10 mx-3 mt-3 mb-0"
          />

          <ResizablePanelGroup
            orientation="horizontal"
            defaultLayout={layout.defaultLayout}
            onLayoutChanged={layout.onLayoutChanged}
            className="min-h-0 flex-1"
          >
            <ResizablePanel
              id="preview"
              minSize="20rem"
              className="relative flex h-full min-w-0 flex-col p-4"
            >
              <MakerPreview
                project={project}
                width={document.width}
                height={document.height}
                canRender={snapshot.canRender}
                version={editor.version}
                pending={editor.behind}
                onDropImage={(file) => void addFile(file, 'image')}
                onReady={editor.restoreFrame}
                steady={masks.painter !== null && panelOpen && !timeline}
              >
                {(busy) =>
                  // Hiding the panel shows the wallpaper as it will look, with nothing drawn over it
                  panelOpen &&
                  !timeline &&
                  (masks.painter && !palette ? (
                    <MaskPainter key={masks.slot} {...masks.painter} document={document} />
                  ) : boned ? (
                    <BoneOverlay
                      document={document}
                      layer={boned}
                      picked={bones?.bone ?? null}
                      onPick={(bone) => setBones({ layerId: boned.id, bone })}
                      change={change}
                    />
                  ) : (
                    <LayerOverlay
                      document={document}
                      selected={selected}
                      onSelect={select}
                      change={change}
                      catchingUp={busy}
                      saving={editor.saving}
                    />
                  ))
                }
              </MakerPreview>
              {timeline && (
                <Timeline
                  document={document}
                  layer={selected}
                  change={change}
                  seek={editor.seek}
                  canWrapLoop={snapshot.canWrapLoop}
                  canAnimateLayers={snapshot.canAnimateLayers}
                  canRunEvents={snapshot.canRunEvents}
                  live={isElectronRenderer() && snapshot.canEditLive && snapshot.canStream}
                />
              )}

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

            <ResizableHandle aria-label="Resize side panel" className={HANDLE} />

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
                ref={sidebar}
                className="bg-sidebar flex h-full min-h-0 flex-col"
                aria-label="Layers and settings"
                hidden={!panelOpen}
              >
                <ResizablePanelGroup
                  orientation="vertical"
                  groupRef={sectionGroup}
                  defaultLayout={sections.defaultLayout}
                  onLayoutChanged={sections.onLayoutChanged}
                  className="min-h-0 flex-1"
                >
                  <SidePanes
                    group={sectionGroup}
                    panesRef={sidePanes}
                    panes={[
                      {
                        id: 'effects',
                        title: 'Effects',
                        defaultSize: '35%',
                        minSize: '8rem',
                        action: (
                          <span title={addEffectUnavailable}>
                            <Button
                              ref={addEffectButton}
                              size="xs"
                              variant="ghost"
                              disabled={addEffectUnavailable !== undefined}
                              onClick={() => selected && setBrowsing(selected.id)}
                            >
                              <Plus />
                              Add
                            </Button>
                          </span>
                        ),
                        children: (
                          <EffectsPane
                            document={document}
                            layer={selected}
                            part={part}
                            change={change}
                            browsing={palette !== null}
                            onAddEffect={(name) => {
                              if (!palette) return
                              // Focus follows the new effect to its row, as the palette closes
                              let effectId: number | undefined
                              flushSync(() =>
                                change((current) => {
                                  const next = addEffect(current, palette.id, name)
                                  const added = next.layers.find((layer) => layer.id === palette.id)
                                  effectId = added && makerLayerEffects(added).at(-1)?.id
                                  select(palette.id, effectId)
                                  return next
                                }),
                              )
                              if (effectId !== undefined) focusRow(`${palette.id}:${effectId}`)
                            }}
                            onClosePalette={closePalette}
                            onRemoveEffect={(effectId) =>
                              selected && removeEffectFrom(selected.id, effectId)
                            }
                            focusText={newText === selected?.id}
                          />
                        ),
                      },
                      {
                        id: 'position',
                        title: 'Position & size',
                        defaultSize: '15%',
                        minSize: '6rem',
                        children: (
                          <PositionPane document={document} layer={selected} change={change} />
                        ),
                      },
                      {
                        id: 'scene',
                        title: 'Scene',
                        defaultSize: '15%',
                        minSize: '6rem',
                        children: (
                          <div className="scrollbar-styled min-h-0 flex-1 overflow-y-auto px-3 pt-3 pb-3">
                            <SceneSettings document={document} change={change} />
                          </div>
                        ),
                      },
                    ]}
                  />
                  <SidebarSection
                    id="layers"
                    label="Layers"
                    header={
                      // Where the fold's arrow would be stays empty, so titles line up
                      <h3 className={cn(SECTION_TITLE, 'flex items-center gap-1.5 px-1')}>
                        <span className="size-3.5" aria-hidden />
                        <SectionHeading title="Layers" count={document.layers.length} />
                      </h3>
                    }
                    action={<AddLayerMenu onAdd={addLayer} addingImage={addingImage} />}
                    defaultSize="35%"
                    minSize="6rem"
                  >
                    <LayerList
                      document={document}
                      selected={selected?.id ?? null}
                      part={part}
                      onSelect={pick}
                      change={change}
                      onRemoveEffect={removeEffectFrom}
                    />
                  </SidebarSection>
                </ResizablePanelGroup>
              </aside>
            </ResizablePanel>
          </ResizablePanelGroup>

          {FILE_LAYERS.map(({ kind, accept }) => (
            <input
              key={kind}
              ref={(input) => {
                fileInputs.current[kind] = input
              }}
              type="file"
              accept={accept}
              className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0]
                if (file) void addFile(file, kind)
                event.target.value = ''
              }}
            />
          ))}
          <ModelChoiceDialog
            models={modelChoice?.models ?? null}
            onClose={() => setModelChoice(null)}
            onPick={(model) => {
              setModelChoice(null)
              if (!modelChoice) return
              const { path } = modelChoice
              void addLayerFrom('model', async () => ({
                kind: 'addModel',
                id: project.id,
                path,
                model,
              }))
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
          {addingImage && 'Adding layer'}
        </p>
      </BoneContext>
    </TextureContext>
  )
}
