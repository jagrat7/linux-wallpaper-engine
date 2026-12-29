import { useEffect, useEffectEvent, useRef, useState, type ComponentProps } from 'react'
import { flushSync } from 'react-dom'
import { useBlocker, useNavigate } from '@tanstack/react-router'
import { useAtomSet } from '@effect/atom-react'
import { AnimatePresence, motion } from 'framer-motion'
import { useMediaQuery, useLocalStorage } from '@uidotdev/usehooks'
import { usePanelRef } from 'react-resizable-panels'
import {
  ArrowLeft,
  Settings2,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  Redo2,
  Undo2,
} from 'lucide-react'
import {
  MAKER_LAYER_IMAGES,
  MAKER_PHOTOSHOP_EXTENSIONS,
  MAKER_MODEL_EXTENSIONS,
  MAKER_SOUND_EXTENSIONS,
  MAKER_VIDEO_EXTENSION,
  makerLayerEffects,
  takesMakerEffects,
  type MakerAction,
  type MakerProject,
  type MakerSnapshot,
  type MakerPaint,
} from '@wallpaperx/contracts/maker'
import { usedPath } from '@wallpaperx/maker-path'
import { addPath, removePoint } from '@/lib/maker-paths'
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
import { IconButton } from '@/components/ui/icon-button'
import { Input } from '@/components/ui/input'
import { useMakerEditor } from '@/hooks/use-maker-editor'
import { TextureContext, useMaskPainting } from '@/hooks/use-mask-painting'
import { isPhotoshop, usePhotoshop } from '@/hooks/use-photoshop'
import {
  addEffectLayer,
  addEffect,
  addLightLayer,
  addParticleLayer,
  addGroupLayer,
  addSolidLayer,
  addSpriteLayer,
  addTextLayer,
  canHaveBones,
  changeLayer,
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
import { addAlbumCover, filePath, pickVideo } from '@/lib/maker-media'
import { MediaContext } from '@/hooks/use-media-import'
import { call, rpcCalls, rpcMutation, useAtomCall } from '@/lib/rpc'
import { cn } from '@/lib/utils'
import { isElectronRenderer } from '@/lib/platform'
import { AddLayerMenu } from './add-layer-menu'
import { useSpaceView } from '@/hooks/use-space-view'
import { addCameraLayer } from '@/lib/maker-space'
import { placeNew } from '@wallpaperx/maker-space'
import { CameraPan } from './camera-pan'
import { SpaceContext } from './space-context'
import { SpaceOverlay } from './space-overlay'
import { BoneOverlay } from './bone-overlay'
import { ApplyProjectButton } from './apply-project-button'
import { DeleteProjectDialog } from './delete-project-dialog'
import { EffectsPane } from './effects-pane'
import { LayerList } from './layer-list'
import { useLayerActions } from './layer-menu'
import { LayerOverlay } from './layer-overlay'
import { ParticlePresetContext } from './particle-context'
import { PathOverlay } from './path-overlay'
import { PathContext } from './path-context'
import { Timeline } from './timeline'
import { MakerPreview, type PreviewHandle } from './maker-preview'
import { OpenWallpaperDialog } from './open-wallpaper-dialog'
import { MaskPainter } from './mask-painter'
import { ModelChoiceDialog } from './model-choice-dialog'
import { ModelImportDialog, type ModelImport } from './model-import-dialog'
import { SaveStatus } from './save-status'
import { SourceNotice } from './source-notice'
import { SceneSettings } from './scene-settings'
import { SceneScriptEditor } from './scene-script-editor'
import { OwnEffectsContext } from './own-effects'
import { useOwnEffects } from './own-effect-dialogs'
import { PositionPane } from './position-pane'
import type { SidePanesHandle } from './side-panes'
import { EditorWorkspace } from './editor-workspace'
import { EditorMenus } from './editor-menus'
import { EditorDock, useEditorLog, type Dock } from './editor-dock'
import { AssetBrowser } from './asset-browser'
import { RendererContext } from './renderer-context'
import { PreviewTools, useEditorView } from './preview-tools'
import { PhotoshopDialog } from './photoshop-dialog'
import { PictureTools } from './picture-tools'
import { ProjectDialog, type ProjectOperation } from './project-dialog'
import { VideoDialog } from './video-dialog'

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
  { kind: 'image', accept: [...MAKER_LAYER_IMAGES, ...MAKER_PHOTOSHOP_EXTENSIONS].join(',') },
  { kind: 'sound', accept: MAKER_SOUND_EXTENSIONS.join(',') },
  { kind: 'model', accept: MAKER_MODEL_EXTENSIONS.join(',') },
  { kind: 'video', accept: MAKER_VIDEO_EXTENSION },
] as const
type FileLayer = (typeof FILE_LAYERS)[number]['kind']

// The editor is inert while it adds a layer, so those calls never overlap
const addFileAtom = rpcMutation('maker.mutate')
// Each picture, font and sound field imports its own, and several can be on their way at once
const importTextureCalls = rpcCalls(
  (action: Extract<MakerAction, { kind: 'addImage' | 'addFile' }>) => call('maker.mutate', action),
)

const readParticlesCalls = rpcCalls((action: Extract<MakerAction, { kind: 'readParticles' }>) =>
  call('maker.mutate', action),
)

/** Edits one project, keeping its live preview, tools and undo history together. */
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
  const space = useSpaceView(document, change, editor)
  const [selectedId, setSelectedId] = useState<number | null>(null)
  // The row picked under the layer; unset, or gone after an undo, it is the layer's first
  const [pickedPart, setPickedPart] = useState<LayerPart | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [addingImage, setAddingImage] = useState(false)
  const photoshop = usePhotoshop(setMessage)
  // The picture whose bones are being placed, and the picked one
  const [bones, setBones] = useState<{ layerId: number; bone: number | null } | null>(null)
  const addFileLayer = useAtomSet(addFileAtom, { mode: 'promise' })
  // A picked scene package with several models, and which they are
  const [modelChoice, setModelChoice] = useState<{ path: string; models: string[] } | null>(null)
  const importTextureFile = useAtomCall(importTextureCalls)
  const readParticles = useAtomCall(readParticlesCalls)
  // The picture whose effect palette replaces its settings in the side panel, while it is open
  const [browsing, setBrowsing] = useState<number | null>(null)
  const [pathEdit, setPathEdit] = useState<number>()
  const [point, pickPoint] = useState(0)
  const [dock, setDock] = useState<Dock | null>(null)
  const timeline = dock === 'timeline'
  // Where the timeline is while a path is selected, whose points can then be dragged at that frame
  const [playhead, setPlayhead] = useState(0)
  const openDock = (next: Dock | null) => {
    if (timeline || next === 'timeline') space.seek(0)
    // A path is only looked along while the timeline is open
    if (timeline && next !== 'timeline' && space.path) space.lookThrough(null)
    if (next === 'timeline') setPathEdit(undefined)
    setDock(next)
  }
  const [dialog, setDialog] = useState<ProjectOperation['kind'] | null>(null)
  const [renderingVideo, setRenderingVideo] = useState(false)
  const [opening, setOpening] = useState(false)
  const [assets, setAssets] = useState(false)
  const [importing, setImporting] = useState(false)
  // What the next picked model is brought in without
  const modelImport = useRef<ModelImport>({})
  const browse = () => setAssets(true)
  const preview = useRef<PreviewHandle>(null)
  const view = useEditorView()
  const log = useEditorLog(project, message, editor.error)
  const canSplit = useMediaQuery('(min-width: 1000px)')
  const [stacked, setStacked] = useLocalStorage('maker-stack-panels', false)
  const split = canSplit && !stacked
  // Follows the side panel, which the toggle or its handle can fold away
  const [panelOpen, setPanelOpen] = useState(true)
  const sidePanel = usePanelRef()
  const sidePanes = useRef<SidePanesHandle>(null)
  // A caption just added, whose text field takes focus
  const [newText, setNewText] = useState<number | null>(null)
  // What the title field shows while it is being typed in, even when emptied
  const [titleDraft, setTitleDraft] = useState<string | null>(null)
  // The hidden file pickers for the layers made from a file
  const fileInputs = useRef<Partial<Record<FileLayer, HTMLInputElement | null>>>({})
  const addEffectButton = useRef<HTMLButtonElement>(null)
  const sidebar = useRef<HTMLDivElement>(null)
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
    if (id !== selected?.id) {
      setPathEdit(undefined)
      pickPoint(0)
    }
    setSelectedId(id)
    setBrowsing(null)
    setNewText(null)
  }

  // A row picked in the layer list, or a layer just added, shows its settings in Effects, even
  // when that section is folded
  const showEffects = () => {
    if (!panelOpen) sidePanel.current?.expand()
    sidePanes.current?.show('effects')
  }
  const pick = (id: number, nextPart?: LayerPart) => {
    showEffects()
    select(id, nextPart)
  }

  const path = selected?.kind === 'path' ? selected : selected && usedPath(document, selected)
  const index = path ? Math.min(point, path.points.length - 1) : 0
  const editingPath =
    !!path && path.id === selected?.id && pathEdit === path.id && !path.locked && !view.clean
  const editPath = (id?: number) => {
    if (id !== undefined) {
      pick(id, 'settings')
      view.setClean(false)
      if (timeline) openDock(null)
    }
    setPathEdit(id)
  }
  const actions = useLayerActions(document, change, pick)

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
        removed: partTitle(layer, effectId, document.effects),
      })
      select(layerId, next ?? undefined)
    })
    // With no effect left, focus goes to the picture's own row
    focusRow(next === null ? String(layerId) : `${layerId}:${next}`)
  }

  const importTexture = async (
    file: File,
    target: 'texture' | 'normal' | MakerPaint = 'texture',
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

  const readParticlePreset = async (preset: string) => {
    setMessage(null)
    const result = await readParticles({ kind: 'readParticles', id: project.id, preset }).catch(
      () => null,
    )
    if (result?.success && result.system) return result.system
    setMessage(result && !result.success ? result.error : 'The particle preset could not be opened')
    return null
  }

  const importFile: ComponentProps<typeof MediaContext>['value']['importFile'] = async (
    file,
    target,
  ) => {
    setMessage(null)
    try {
      const result = await importTextureFile({
        kind: 'addFile',
        id: project.id,
        path: filePath(file),
        target,
      })
      if (result.success && result.file) return result.file
      setMessage(result.success ? 'The file could not be added' : result.error)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'The file could not be added')
    }
    return null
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

  const own = useOwnEffects({
    project,
    snapshot,
    document,
    layer: selected,
    flush,
    replace: editor.replace,
    change,
    pick,
    report: setMessage,
  })

  const save = async () => {
    const saved = editor.error ? await editor.retry() : await flush()
    if (saved && !editor.saving && !editor.error) log.append('Saved ' + document.title)
  }

  // Ctrl+Z and Ctrl+Shift+Z (or Ctrl+Y) step through the edits, outside text fields. While a mask
  // is painted, [ and ] resize the brush, I picks up a grey level and Escape puts the brush down
  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (
      addingImage ||
      event.defaultPrevented ||
      dialog ||
      opening ||
      assets ||
      deleting ||
      modelChoice ||
      own.open
    )
      return
    if (
      event.target instanceof Element &&
      event.target.closest(
        '[role$="dialog"],[role="menu"],[role="listbox"],[data-slot="popover-content"]',
      )
    )
      return
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
      event.preventDefault()
      if (event.target instanceof HTMLElement && isTyping(event.target)) event.target.blur()
      if (event.shiftKey) setDialog('copy')
      else void save()
      return
    }
    if (isTyping(event.target)) return
    if (editingPath && (event.key === 'Escape' || event.key === 'Delete')) {
      event.preventDefault()
      if (event.key === 'Escape') editPath()
      else
        change((current) =>
          changeLayer(current, path.id, (layer) =>
            layer.kind === 'path' ? removePoint(layer, index) : layer,
          ),
        )
      return
    }
    if (masks.painter && event.key === 'Escape') masks.stop()
    if (masks.painter && (event.key === '[' || event.key === ']')) {
      const { size } = masks.context.brush
      // At least a pixel, so the smallest brushes grow too
      masks.context.setBrush({
        size: event.key === ']' ? Math.max(size + 1, size * 1.2) : size / 1.2,
      })
    }
    if (!(event.ctrlKey || event.metaKey)) {
      // A dropdown picks its choices by letter
      const focused = event.target instanceof Element ? event.target : null
      if (focused?.closest('[role="combobox"]')) return
      // A focused button is not the layer: the layer list and the canvas remove their own
      const removes = event.key === 'Delete' && !focused?.closest('button')
      if (!masks.painter && !boned && !timeline && selected && removes) {
        event.preventDefault()
        actions.remove(selected)
        return
      }
      if (masks.painter && event.key.toLowerCase() === 'i') masks.context.togglePicking()
      if (event.altKey || masks.painter || boned) return
      const key = event.key.toLowerCase()
      if (key === 'home') view.fit()
      else if (key === 'g') view.setGrid(!view.grid)
      else if (key === 'b') view.setBox(!view.box)
      else if (key === 'p') view.setClean(!view.clean)
      else if (key === 'escape' && view.clean) view.setClean(false)
      else if (key === 'v') view.setTool('select')
      else if (key === 'w') view.setTool('move')
      else if (key === 'e') view.setTool('rotate')
      else if (key === 'r') view.setTool('scale')
      else return
      event.preventDefault()
      return
    }
    const key = event.key.toLowerCase()
    if (key === 'd' && selected) actions.duplicate(selected)
    else if (key === 'n') setDialog('new')
    else if (key === 'o') void navigate({ to: '/create' })
    else if (key === 'z' && !event.shiftKey) editor.undo()
    else if ((key === 'z' && event.shiftKey) || key === 'y') editor.redo()
    else return
    event.preventDefault()
  })
  useEffect(() => {
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  const addFile = async (file: File, kind: FileLayer) => {
    if (isPhotoshop(file)) return photoshop.open(file)
    return addLayerFrom(kind === 'image' ? 'picture' : kind, async () =>
      kind === 'image'
        ? { kind: 'addImage', id: project.id, image: (await pickImage(file)).image }
        : kind === 'sound'
          ? { kind: 'addSound', id: project.id, sound: await pickSound(file) }
          : kind === 'video'
            ? { kind: 'addVideo', id: project.id, ...(await pickVideo(file)) }
            : { kind: 'addModel', id: project.id, path: pickModel(file), ...modelImport.current },
    )
  }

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
      const replaced = added.kind === 'addPhotoshop' ? added.replace : undefined
      pick(replaced ?? result.project.document.layers.at(-1)?.id ?? 0)
      setNote(result.note ?? null)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : `The ${noun} could not be added`)
    } finally {
      setAddingImage(false)
    }
  }

  const addLayer = (kind: NewLayerKind, preset?: string) => {
    view.setClean(false)
    if (kind === 'model') {
      setImporting(true)
      return
    }
    if (kind === 'image' || kind === 'sound' || kind === 'video') {
      fileInputs.current[kind]?.click()
      return
    }
    showEffects()
    change((current) => {
      const added =
        kind === 'path'
          ? addPath(current)
          : kind === 'text'
            ? addTextLayer(current, preset)
            : kind === 'group'
              ? addGroupLayer(current)
              : kind === 'composition' || kind === 'screen' || kind === 'canvas'
                ? addEffectLayer(current, kind)
                : kind === 'solid'
                  ? preset === 'album'
                    ? addAlbumCover(current)
                    : addSolidLayer(current)
                  : kind === 'light'
                    ? addLightLayer(current)
                    : kind === 'camera'
                      ? addCameraLayer(current)
                      : kind === 'sprite'
                        ? addSpriteLayer(current)
                        : addParticleLayer(current, preset)
      const next = {
        ...added,
        layers: added.layers.map((layer, index) =>
          index === current.layers.length ? placeNew(current, layer) : layer,
        ),
      }
      const id = next.layers.at(-1)?.id ?? null
      if (kind === 'path' && id !== null) editPath(id)
      else select(id ?? 0, 'settings')
      if (kind === 'text' && !preset) setNewText(id)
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

  const content = (
    <PathContext
      value={{
        editing: editingPath,
        edit: editPath,
        index,
        pick: pickPoint,
        timeline: () => openDock('timeline'),
        supported: snapshot.canUsePaths,
      }}
    >
      <SpaceContext value={{ view: space, timeline: () => openDock('timeline') }}>
        <MediaContext value={{ importFile, canPlayMedia: snapshot.canPlayMedia }}>
          <TextureContext value={masks.context}>
            <PictureTools
              bones={{ editing: boned && bones, edit: setBones }}
              projectId={project.id}
              document={document}
              change={change}
              select={pick}
              importTexture={importTexture}
              updatePhotoshop={(replace, { path, as }) =>
                void addLayerFrom('Photoshop file', async () => ({
                  kind: 'addPhotoshop',
                  id: project.id,
                  path,
                  as,
                  replace,
                }))
              }
              onError={setMessage}
              onNote={setNote}
            >
              {/* Held still while a picture is added, since the document it comes back in replaces this one */}
              <div
                ref={sidebar}
                className="flex h-full min-h-0 flex-col [--muted-foreground:color-mix(in_oklab,var(--foreground)_65%,var(--background))]"
                inert={addingImage}
              >
                <header
                  className={cn('flex h-12 shrink-0 items-center gap-2 border-b px-3', DIVIDER)}
                >
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    onClick={() => void navigate({ to: '/create' })}
                    aria-label="All projects"
                    title="All projects"
                  >
                    <ArrowLeft className="size-4" />
                  </Button>
                  <EditorMenus
                    cameras={snapshot.canDrawSpace}
                    project={project}
                    projects={snapshot.projects}
                    editor={editor}
                    view={view}
                    actions={actions}
                    selected={selected}
                    open={setDialog}
                    renderVideo={() => setRenderingVideo(true)}
                    openWallpaper={() => setOpening(true)}
                    remove={() => setDeleting(true)}
                    save={() => void save()}
                    browse={browse}
                    add={addLayer}
                    dock={dock}
                    onDock={openDock}
                    stacked={stacked}
                    onStacked={setStacked}
                    canSplit={canSplit}
                  />
                  <span aria-hidden className="bg-border h-4 w-px shrink-0" />
                  <Input
                    value={titleDraft ?? document.title}
                    onChange={(event) => setTitleDraft(event.target.value)}
                    onBlur={commitTitle}
                    onKeyDown={(event) => {
                      if (event.key === 'Escape') titleCancelled.current = true
                      if (event.key === 'Enter' || event.key === 'Escape')
                        event.currentTarget.blur()
                    }}
                    aria-label="Title"
                    title="Rename"
                    className="hover:border-input focus-visible:border-ring [field-sizing:content] h-9 w-auto max-w-md min-w-14 shrink border-transparent bg-transparent px-2 text-sm font-semibold shadow-none md:text-sm dark:bg-transparent"
                  />
                  <SourceNotice document={document} pick={pick} />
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
                    <SceneScriptEditor
                      id={project.id}
                      document={document}
                      selected={typeof part === 'number' ? part : selected?.id}
                      canTest={snapshot.canStream && snapshot.canRunEvents && isElectronRenderer()}
                      followsHdr={snapshot.canUseSceneApi}
                      change={change}
                    />
                    <IconButton
                      icon={Settings2}
                      aria-label="Project settings"
                      title="Project settings"
                      onClick={() => setDialog('settings')}
                    />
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
                  </div>
                </header>

                <PreviewTools controls={view} />
                <ErrorMessage
                  message={message}
                  setMessage={setMessage}
                  className="bg-destructive/10 mx-3 mt-3 mb-0"
                />
                <ErrorMessage note message={note} setMessage={setNote} className="mx-3 mt-3 mb-0" />

                <EditorWorkspace
                  key={String(split)}
                  split={split}
                  panelRef={sidePanel}
                  panelOpen={panelOpen}
                  onPanelOpen={setPanelOpen}
                  panesRef={sidePanes}
                  properties={{
                    id: 'effects',
                    title: 'Properties',
                    defaultSize: '68%',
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
                          Add effect
                        </Button>
                      </span>
                    ),
                    children: (
                      <ParticlePresetContext value={readParticlePreset}>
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
                      </ParticlePresetContext>
                    ),
                  }}
                  position={{
                    id: 'position',
                    title: 'Position & size',
                    defaultSize: '32%',
                    minSize: '6rem',
                    children: <PositionPane document={document} layer={selected} change={change} />,
                  }}
                  scene={
                    <div className="scrollbar-styled min-h-0 flex-1 overflow-y-auto px-3 pt-3 pb-3">
                      <SceneSettings
                        document={document}
                        change={change}
                        followsHdr={snapshot.canUseSceneApi}
                      />
                    </div>
                  }
                  count={document.layers.length}
                  add={
                    <AddLayerMenu
                      onAdd={addLayer}
                      browse={browse}
                      addingImage={addingImage}
                      space={document.space !== undefined && snapshot.canDrawSpace}
                      cameras={snapshot.canDrawSpace}
                    />
                  }
                  layers={
                    <LayerList
                      actions={actions}
                      document={document}
                      selected={selected?.id ?? null}
                      part={part}
                      onSelect={pick}
                      change={change}
                      onRemoveEffect={removeEffectFrom}
                    />
                  }
                >
                  <EditorDock
                    project={project}
                    dock={dock}
                    onDock={openDock}
                    document={document}
                    change={change}
                    pick={pick}
                    browse={browse}
                    log={log}
                    timeline={
                      <Timeline
                        document={document}
                        layer={selected}
                        change={change}
                        path={space.camera?.id === selected?.id ? space.path?.id : undefined}
                        seek={space.seek}
                        showPathAt={setPlayhead}
                        canShare={snapshot.canShareAnimations}
                        canWrapLoop={snapshot.canWrapLoop}
                        canAnimateLayers={snapshot.canAnimateLayers}
                        canDrawParticles={snapshot.canDrawParticles}
                        canRunEvents={snapshot.canRunEvents}
                        live={isElectronRenderer() && snapshot.canEditLive && snapshot.canStream}
                      />
                    }
                  >
                    <MakerPreview
                      controls={view}
                      previewRef={preview}
                      project={project}
                      width={document.width}
                      height={document.height}
                      canRender={snapshot.canRender}
                      version={editor.version}
                      pending={editor.behind}
                      onDropImage={(file) => {
                        const ext = file.name.slice(file.name.lastIndexOf('.')).toLowerCase()
                        const kind = MAKER_MODEL_EXTENSIONS.some((item) => item === ext)
                          ? 'model'
                          : MAKER_SOUND_EXTENSIONS.some((item) => item === ext)
                            ? 'sound'
                            : ext === MAKER_VIDEO_EXTENSION
                              ? 'video'
                              : 'image'
                        void addFile(file, kind)
                      }}
                      onReady={editor.restoreFrame}
                      steady={(editingPath || masks.painter !== null) && !view.clean && !timeline}
                    >
                      {(busy) =>
                        // Hiding the panel shows the wallpaper as it will look, with nothing drawn over it
                        !view.clean &&
                        (timeline && !document.space && !space.look ? (
                          selected?.kind === 'path' &&
                          snapshot.canUsePaths && (
                            <PathOverlay
                              path={selected}
                              document={document}
                              change={change}
                              editing={!selected.locked}
                              index={index}
                              pick={pickPoint}
                              seconds={playhead}
                            />
                          )
                        ) : masks.painter && !palette ? (
                          <>
                            {document.space && (
                              <SpaceOverlay
                                document={document}
                                selected={null}
                                onSelect={() => undefined}
                                change={change}
                                view={view}
                                space={space}
                                timeline={false}
                              />
                            )}
                            <MaskPainter
                              key={masks.slot}
                              {...masks.painter}
                              document={document}
                              view={document.space ? (space.pose ?? undefined) : undefined}
                            />
                          </>
                        ) : boned ? (
                          <BoneOverlay
                            document={document}
                            layer={boned}
                            picked={bones?.bone ?? null}
                            onPick={(bone) => setBones({ layerId: boned.id, bone })}
                            change={change}
                          />
                        ) : document.space ? (
                          <SpaceOverlay
                            document={document}
                            selected={selected}
                            onSelect={select}
                            change={change}
                            view={view}
                            space={space}
                            timeline={timeline}
                            canDraw={snapshot.canDrawSpace}
                          />
                        ) : space.look ? (
                          <CameraPan document={document} space={space} />
                        ) : (
                          <>
                            {!editingPath && (
                              <LayerOverlay
                                tool={view.tool}
                                showBox={view.box}
                                document={document}
                                selected={selected}
                                onSelect={select}
                                change={change}
                                catchingUp={busy}
                                saving={editor.saving}
                              />
                            )}
                            {path && (path.visible || editingPath) && (
                              <PathOverlay
                                path={path}
                                document={document}
                                change={change}
                                editing={editingPath}
                                index={index}
                                pick={pickPoint}
                              />
                            )}
                          </>
                        ))
                      }
                    </MakerPreview>
                  </EditorDock>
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
                </EditorWorkspace>
                {assets && (
                  <AssetBrowser
                    cameras={snapshot.canDrawSpace}
                    project={project}
                    live={snapshot.canStream && isElectronRenderer()}
                    onAdd={addLayer}
                    onClose={() => setAssets(false)}
                  />
                )}
                {opening && <OpenWallpaperDialog onClose={() => setOpening(false)} flush={flush} />}
                {dialog && (
                  <ProjectDialog
                    operation={
                      dialog === 'new'
                        ? { kind: 'new' }
                        : dialog === 'copy' || dialog === 'export'
                          ? { kind: dialog, project: { ...project, document } }
                          : {
                              kind: 'settings',
                              project,
                              document,
                              change,
                              capture: () => preview.current?.capture(),
                            }
                    }
                    onClose={() => setDialog(null)}
                    flush={flush}
                  />
                )}
                {renderingVideo && (
                  <VideoDialog
                    project={{ ...project, document }}
                    snapshot={snapshot}
                    flush={flush}
                    onClose={() => setRenderingVideo(false)}
                  />
                )}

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
                <PhotoshopDialog
                  photoshop={photoshop}
                  onPick={(path, as) =>
                    void addLayerFrom('Photoshop file', async () => ({
                      kind: 'addPhotoshop',
                      id: project.id,
                      path,
                      as,
                    }))
                  }
                />
                <ModelImportDialog
                  canPaint={snapshot.canPlayMotion}
                  open={importing}
                  space={document.space !== undefined}
                  onClose={() => setImporting(false)}
                  onChoose={(options) => {
                    setImporting(false)
                    modelImport.current = options
                    fileInputs.current.model?.click()
                  }}
                />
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
            </PictureTools>
          </TextureContext>
        </MediaContext>
      </SpaceContext>
    </PathContext>
  )

  return (
    <RendererContext value={snapshot}>
      <OwnEffectsContext value={own.context}>
        {content}
        {own.dialogs}
      </OwnEffectsContext>
    </RendererContext>
  )
}
