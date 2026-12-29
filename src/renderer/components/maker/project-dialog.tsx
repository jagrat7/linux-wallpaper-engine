import { useRef, useState } from 'react'
import { useAtomSet, useAtomValue } from '@effect/atom-react'
import { ArrowLeftRight, Camera, Folder, ImagePlus, RotateCcw } from 'lucide-react'
import {
  MAKER_LAYER_IMAGES,
  MAKER_IMAGE_TYPES,
  MAKER_MAX_IMAGE_SIDE,
  MAKER_MEDIA_EXTENSIONS,
  type MakerAction,
  type MakerDocument,
  type MakerProject,
} from '@wallpaperx/contracts/maker'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { IconButton } from '@/components/ui/icon-button'
import { LoadingButton } from '@/components/loading-button'
import { useCreateProject } from '@/hooks/use-create-project'
import type { MakerChange } from '@/hooks/use-maker-editor'
import { pickImage, pickMedia, translateLayer } from '@/lib/maker'
import { isElectronRenderer, mediaUrl } from '@/lib/platform'
import { call, dataOf, rpcCalls, rpcMutation, rpcQuery, useAtomCall } from '@/lib/rpc'
import { ColorRow } from './color-row'

const openFolderAtom = rpcMutation('window.openExternal')
const exportCalls = rpcCalls((action: Extract<MakerAction, { from: string }>) =>
  call('maker.mutate', action),
)
const importCalls = rpcCalls((action: Extract<MakerAction, { kind: 'addImage' }>) =>
  call('maker.mutate', action),
)
const resolutions = [
  [1920, 1080],
  [2560, 1440],
  [3840, 2160],
  [3440, 1440],
  [1080, 1920],
] as const

const TEMPLATE_FILES = {
  gif: {
    accept: 'image/gif',
    label: 'Animated GIF file',
    note: 'GIF frames become one looping layer.',
  },
  flag: {
    accept: MAKER_LAYER_IMAGES.join(','),
    label: 'Flag image',
    note: 'A still image becomes a cloth flag.',
  },
  video: {
    accept: MAKER_MEDIA_EXTENSIONS.video.join(','),
    label: 'Video file',
    note: 'The video plays as the wallpaper.',
  },
  web: {
    accept: MAKER_MEDIA_EXTENSIONS.web.join(','),
    label: 'HTML file',
    note: 'Everything in its folder is copied with it.',
  },
} as const

export type ProjectOperation =
  | { kind: 'new' }
  | { kind: 'export'; project: MakerProject }
  | { kind: 'copy'; project: MakerProject }
  | {
      kind: 'settings'
      project: MakerProject
      document: MakerDocument
      change: MakerChange
      capture: () => string | undefined
    }

/** A new 2D scene, a separate copy, or an edit to the current project's metadata and canvas. */
export function ProjectDialog({
  operation,
  onClose,
  flush,
}: {
  operation: ProjectOperation
  onClose: () => void
  flush?: () => Promise<boolean>
}) {
  const project = operation.kind === 'new' ? undefined : operation.project
  const scene = operation.kind === 'settings' ? operation.document : project?.document
  const [title, setTitle] = useState(
    operation.kind === 'copy' ? `${scene?.title} copy` : (scene?.title ?? ''),
  )
  const [template, setTemplate] = useState<'2d' | '3d' | 'flag' | 'gif' | 'video' | 'web'>('2d')
  const blank = template === '2d' || template === '3d'
  const [templateFile, setTemplateFile] = useState<File>()
  const [width, setWidth] = useState(String(scene?.width ?? 1920))
  const [height, setHeight] = useState(String(scene?.height ?? 1080))
  const [color, setColor] = useState(scene?.schemeColor ?? '0 0 0')
  const [preview, setPreview] = useState<string | null>()
  const [exported, setExported] = useState<string>()
  const exportProject = useAtomCall(exportCalls)
  const openFolder = useAtomSet(openFolderAtom)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const { start } = useCreateProject()
  const canDrawSpace = useAtomValue(rpcQuery('maker.snapshot'), dataOf)?.canDrawSpace ?? false
  const upload = useAtomCall(importCalls)
  const thumbnail =
    preview === undefined && project?.thumbnail
      ? mediaUrl(project.thumbnail, project.updatedAt)
      : preview

  const save = async () => {
    setError(null)
    setBusy(true)
    try {
      if (flush && !(await flush())) throw new Error('Save the current project before continuing')
      const name = title.trim()
      const size = { width: Number(width), height: Number(height) }
      if (operation.kind === 'new') {
        if (blank) {
          await start({
            kind: 'create',
            title: name,
            ...size,
            ...(template === '3d' && { template: '3d' }),
          })
        } else if (template === 'video' || template === 'web') {
          if (!templateFile) throw new Error('Choose a file')
          await start({ kind: 'create', title: name, media: pickMedia(templateFile, template) })
        } else {
          if (!templateFile)
            throw new Error(template === 'flag' ? 'Choose a flag image' : 'Choose an animated GIF')
          const picked = await pickImage(templateFile)
          if (template === 'flag' && picked.image.sheet)
            throw new Error('The Flag template needs a still image')
          await start({
            kind: 'create',
            title: name,
            image: picked.image,
            ...(template === 'flag' && { template: 'flag' }),
          })
        }
      } else if (operation.kind === 'export') {
        const result = await exportProject({
          kind: 'create',
          title: name,
          from: operation.project.id,
          format: 'native',
        })
        if (!result.success) throw new Error(result.error)
        if (!result.exported) throw new Error('Could not write the project')
        setExported(result.exported)
        return
      } else if (operation.kind === 'copy') {
        await start({ kind: 'create', title: name, from: operation.project.id })
      } else {
        let file = preview === null ? undefined : operation.document.preview
        if (preview) {
          const result = await upload({
            kind: 'addImage',
            id: operation.project.id,
            target: 'preview',
            image: { name: 'preview.png', data: preview.split(',')[1] },
          })
          if (!result.success) throw new Error(result.error)
          if (!result.preview) throw new Error('Could not import the preview image')
          file = result.preview
        }
        operation.change((current) => {
          const dx = (size.width - current.width) / 2
          const dy = (size.height - current.height) / 2
          return {
            ...current,
            ...size,
            title: name,
            preview: file,
            schemeColor: color,
            // Move the whole composition together, including the absolute keys on its layers.
            layers:
              // A camera is placed from the middle, and what is in a 3D scene from nothing on the canvas
              (dx || dy) && !current.space
                ? current.layers.map((layer) =>
                    layer.kind === 'camera' ? layer : translateLayer(layer, dx, dy),
                  )
                : current.layers,
          }
        })
      }
      onClose()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The project could not be saved')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose()
      }}
    >
      <DialogContent className="scrollbar-styled max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {operation.kind === 'new'
              ? 'New wallpaper'
              : operation.kind === 'copy'
                ? 'Save as'
                : operation.kind === 'export'
                  ? 'Export for Wallpaper Engine'
                  : 'Project settings'}
          </DialogTitle>
          <DialogDescription>
            {exported
              ? 'Open the new project in the Wallpaper Engine editor. Changes there stay separate from this project.'
              : operation.kind === 'export'
                ? 'Write an independent copy to Wallpaper Engine’s My Projects folder with editable paths and animations.'
                : operation.kind === 'new'
                  ? 'Start flat or in 3D, or from a file.'
                  : operation.kind === 'copy'
                    ? 'The new project will include a copy of all your assets.'
                    : scene?.media
                      ? 'How the library shows this wallpaper.'
                      : 'Changing the resolution keeps the composition centered.'}
          </DialogDescription>
        </DialogHeader>
        {exported ? (
          <>
            <p
              role="status"
              className="bg-muted rounded-md p-3 font-mono text-xs break-all select-text"
            >
              {exported}
            </p>
            <DialogFooter>
              {isElectronRenderer() && (
                <Button
                  variant="outline"
                  onClick={() =>
                    openFolder({
                      url: 'file://' + exported.split('/').map(encodeURIComponent).join('/'),
                    })
                  }
                >
                  <Folder />
                  Open project folder
                </Button>
              )}
              <Button onClick={onClose}>Done</Button>
            </DialogFooter>
          </>
        ) : (
          <form
            inert={busy}
            className="space-y-5"
            onSubmit={(event) => {
              event.preventDefault()
              if (!busy && title.trim()) void save()
            }}
          >
            <label className="grid gap-2 text-sm font-medium">
              Project name
              <Input
                required
                placeholder="New project"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                onFocus={(event) => event.target.select()}
              />
            </label>
            {operation.kind === 'new' && (
              <fieldset className="space-y-2">
                <legend className="text-sm font-medium">Template</legend>
                <select
                  aria-label="Template"
                  className="border-input bg-background h-9 w-full rounded-md border px-2 text-sm"
                  value={template}
                  onChange={(event) => {
                    setTemplate(event.target.value as typeof template)
                    setTemplateFile(undefined)
                  }}
                >
                  <option value="2d">2D scene</option>
                  {canDrawSpace && <option value="3d">3D scene</option>}
                  <option value="flag">Flag</option>
                  <option value="gif">Animated GIF</option>
                  <option value="video">Video</option>
                  <option value="web">Web page</option>
                </select>
                {!blank && (
                  <div className="flex items-center gap-2">
                    <Input
                      type="file"
                      accept={TEMPLATE_FILES[template].accept}
                      aria-label={TEMPLATE_FILES[template].label}
                      onChange={(event) => setTemplateFile(event.target.files?.[0])}
                    />
                    <span className="text-muted-foreground text-xs">
                      {TEMPLATE_FILES[template].note}
                    </span>
                  </div>
                )}
              </fieldset>
            )}
            {((operation.kind === 'settings' && !scene?.media && !scene?.source?.fixedSize) ||
              (operation.kind === 'new' && blank)) && (
              <fieldset className="space-y-2">
                <legend className="text-sm font-medium">Resolution</legend>
                <div className="flex items-center gap-2">
                  <Input
                    type="number"
                    required
                    aria-label="Canvas width"
                    value={width}
                    min={1}
                    max={MAKER_MAX_IMAGE_SIDE}
                    onChange={(event) => setWidth(event.target.value)}
                  />
                  <span className="text-muted-foreground">×</span>
                  <Input
                    type="number"
                    required
                    aria-label="Canvas height"
                    value={height}
                    min={1}
                    max={MAKER_MAX_IMAGE_SIDE}
                    onChange={(event) => setHeight(event.target.value)}
                  />
                  <IconButton
                    icon={ArrowLeftRight}
                    type="button"
                    title="Swap width and height"
                    aria-label="Swap width and height"
                    className="shrink-0"
                    onClick={() => {
                      setWidth(height)
                      setHeight(width)
                    }}
                  />
                </div>
                <div className="flex flex-wrap gap-1">
                  {resolutions.map(([w, h]) => (
                    <Button
                      key={w}
                      size="xs"
                      type="button"
                      variant={Number(width) === w && Number(height) === h ? 'secondary' : 'ghost'}
                      onClick={() => {
                        setWidth(String(w))
                        setHeight(String(h))
                      }}
                    >
                      {w} × {h}
                    </Button>
                  ))}
                </div>
              </fieldset>
            )}
            {operation.kind === 'settings' && (
              <>
                <ColorRow label="Scheme color" value={color} onChange={setColor} />
                <div className="flex gap-4">
                  <div className="bg-muted flex size-20 shrink-0 items-center justify-center overflow-hidden rounded-md border">
                    {thumbnail ? (
                      <img
                        className="size-full object-cover"
                        alt="Project preview"
                        src={thumbnail}
                      />
                    ) : (
                      <span className="text-muted-foreground text-xs">Automatic</span>
                    )}
                  </div>
                  <div className="flex flex-wrap content-center items-center gap-1">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        const image = operation.capture()
                        if (image) {
                          setPreview(image)
                          setError(null)
                        } else setError('Wait for the scene to render before capturing a preview')
                      }}
                    >
                      <Camera />
                      Capture preview
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => input.current?.click()}
                    >
                      <ImagePlus />
                      Import file
                    </Button>
                    <input
                      ref={input}
                      hidden
                      type="file"
                      accept={MAKER_IMAGE_TYPES.join(',')}
                      onChange={async (event) => {
                        const file = event.target.files?.[0]
                        event.target.value = ''
                        if (!file) return
                        setBusy(true)
                        try {
                          setPreview((await pickImage(file)).src)
                          setError(null)
                        } catch (reason) {
                          setError(
                            reason instanceof Error ? reason.message : 'Could not read that image',
                          )
                        } finally {
                          setBusy(false)
                        }
                      }}
                    />
                    {(preview === undefined ? scene?.preview : preview) && (
                      <Button
                        type="button"
                        size="xs"
                        variant="ghost"
                        onClick={() => setPreview(null)}
                      >
                        <RotateCcw />
                        Use automatic preview
                      </Button>
                    )}
                  </div>
                </div>
              </>
            )}
            {error && (
              <p role="alert" className="text-destructive text-sm">
                {error}
              </p>
            )}
            <DialogFooter>
              <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
                Cancel
              </Button>
              <LoadingButton
                type="submit"
                variant="default"
                isDisabled={!title.trim() || (operation.kind === 'new' && !blank && !templateFile)}
                isLoading={busy}
                loadingText="Saving…"
              >
                {operation.kind === 'new'
                  ? 'Create'
                  : operation.kind === 'copy'
                    ? 'Save copy'
                    : operation.kind === 'export'
                      ? 'Export project'
                      : 'Save changes'}
              </LoadingButton>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}
