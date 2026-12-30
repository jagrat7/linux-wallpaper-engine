import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { ChevronDown, CodeXml, Play, Square } from 'lucide-react'
import {
  makerPreviewUrl,
  type MakerDocument,
  type MakerDraft,
  type MakerEffectDefinition,
  type MakerEffectFile,
  type MakerShaderError,
  type ScriptConsole,
} from '@wallpaperx/contracts/maker'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { usePreviewStream } from '@/hooks/use-preview-stream'
import { cn } from '@/lib/utils'
import { ConfirmDiscard } from './confirm-discard'
import { SHADER_SNIPPETS, snippetNumber } from './shader-snippets'

// The code editor is large, and only this dialog needs it
const ShaderCode = lazy(() => import('./shader-code'))

const fileLabel = (path: string) =>
  path.endsWith('/effect.json') ? 'effect.json' : path.slice(path.lastIndexOf('/') + 1)
const FILE_KINDS: Record<string, string> = {
  frag: 'Colors',
  vert: 'Geometry',
  geom: 'Geometry stage',
  h: 'Include',
}
const fileKind = (path: string) =>
  path.startsWith('materials/')
    ? 'Material'
    : path.startsWith('effects/')
      ? 'Passes'
      : (FILE_KINDS[path.slice(path.lastIndexOf('.') + 1)] ?? 'Shader')

interface EffectEditorProps {
  projectId: string
  definition: MakerEffectDefinition
  /** The effect's files as they are saved. */
  files: readonly MakerEffectFile[]
  /** What a test plays: the wallpaper, with the effect on some layer. */
  document: MakerDocument
  canTest: boolean
  /** The renderer says where a shader does not compile. */
  canReportErrors: boolean
  /** Writes the changed files; resolves to why it could not, or null. */
  onSave: (files: MakerEffectFile[]) => Promise<string | null>
  onClose: () => void
}

/**
 * Edits the files of one of the project's own effects: its shaders, materials and effect.json. A
 * test plays the wallpaper with the edited files from a copy, and marks shader errors at their
 * lines. The settings a shader declares show up in the effect's settings once it is saved.
 */
export function EffectEditor({
  projectId,
  definition,
  files,
  document,
  canTest,
  canReportErrors,
  onSave,
  onClose,
}: EffectEditorProps) {
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [path, setPath] = useState(
    () => (files.find((file) => file.path.endsWith('.frag')) ?? files[0])?.path ?? '',
  )
  const [target, setTarget] = useState<{ line: number } | null>(null)
  const [errors, setErrors] = useState<MakerShaderError[]>([])
  const [failure, setFailure] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [discarding, setDiscarding] = useState(false)
  const [test, setTest] = useState<{ draft: MakerDraft; url: string } | null>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [insert, setInsert] = useState<{ text: (text: string) => void } | null>(null)
  const ready = useCallback(
    (put: ((text: string) => void) | null) => setInsert(put && { text: put }),
    [],
  )
  const live = usePreviewStream(canvas, test?.url ?? null, test?.draft)

  const textOf = (file: MakerEffectFile) => drafts[file.path] ?? file.text
  const changed = files.flatMap((file) =>
    textOf(file) === file.text ? [] : [{ path: file.path, text: textOf(file) }],
  )
  const file = files.find((candidate) => candidate.path === path)
  const source = file ? textOf(file) : ''

  useEffect(() => {
    if (!test) return undefined
    let ended = false
    const poll = async () => {
      const response = await fetch(`${test.url}&console`, { cache: 'no-store' })
      const { shaders }: ScriptConsole = await response.json()
      if (!ended)
        setErrors((shown) => (JSON.stringify(shown) === JSON.stringify(shaders) ? shown : shaders))
    }
    const timer = setInterval(() => void poll().catch(() => undefined), 500)
    return () => {
      ended = true
      clearInterval(timer)
    }
  }, [test])

  const run = (started: number) => {
    setErrors([])
    setFailure(null)
    setTest({
      draft: { document, files: changed },
      url: `${makerPreviewUrl(projectId, started)}&test=${crypto.randomUUID()}`,
    })
  }
  const edit = (text: string) => {
    setDrafts({ ...drafts, [path]: text })
    // What it said is about the source before
    setErrors((shown) => shown.filter((error) => error.file !== path))
    setFailure(null)
  }
  const save = async () => {
    setSaving(true)
    const error = await onSave(changed)
    setSaving(false)
    setFailure(error)
    if (error === null) onClose()
  }
  const requestClose = () => (changed.length > 0 ? setDiscarding(true) : onClose())
  const goTo = (error: MakerShaderError) => {
    // An error without a line names the shader, whose colours are the likelier place
    const found =
      files.find((candidate) => candidate.path === error.file) ??
      files.find((candidate) => candidate.path === `${error.file}.frag`)
    if (!found) return
    setPath(found.path)
    if (error.line) setTarget({ line: error.line })
  }
  const pointer = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    live.setPointer(
      (event.clientX - rect.left) / rect.width,
      (event.clientY - rect.top) / rect.height,
      (event.buttons & 3) | 4,
    )
  }

  const status = !canTest
    ? 'Testing needs the app window.'
    : !test
      ? 'Test the effect to see it here, with any shader errors.'
      : live.starting
        ? 'Starting preview…'
        : canReportErrors
          ? 'Running · No shader errors'
          : 'Running · This version can’t show shader errors'

  return (
    <>
      <Dialog open onOpenChange={(open) => !open && requestClose()}>
        <DialogContent className="w-[94vw] max-w-6xl gap-0 overflow-hidden p-0">
          <header className="border-b px-5 py-4">
            <DialogTitle className="flex items-center gap-2">
              <CodeXml className="size-5" />
              {definition.name}
            </DialogTitle>
            <DialogDescription className="mt-1">
              Uniforms and combos with an annotation become the effect’s settings. Saving can’t be
              undone.
            </DialogDescription>
          </header>
          <div className="grid h-[min(62vh,560px)] grid-cols-[minmax(9rem,16%)_1fr] grid-rows-[minmax(0,1fr)]">
            <nav aria-label="Files" className="scrollbar-styled overflow-y-auto border-r p-2">
              {files.map((candidate) => {
                const wrong = errors.some((error) => error.file === candidate.path)
                const edited = changed.some((other) => other.path === candidate.path)
                return (
                  <button
                    key={candidate.path}
                    type="button"
                    title={candidate.path}
                    aria-pressed={candidate.path === path}
                    className={cn(
                      'group/file hover:bg-accent flex w-full flex-col rounded-md px-2 py-1.5 text-left text-sm',
                      candidate.path === path && 'bg-accent text-accent-foreground font-medium',
                    )}
                    onClick={() => setPath(candidate.path)}
                  >
                    <span className={cn('truncate', wrong && 'text-destructive')}>
                      {fileLabel(candidate.path)}
                      {edited && ' •'}
                    </span>
                    <span className="text-muted-foreground group-hover/file:text-foreground group-aria-pressed/file:text-accent-foreground text-xs font-normal">
                      {fileKind(candidate.path)}
                    </span>
                  </button>
                )
              })}
            </nav>
            <div className="flex min-h-0 min-w-0 flex-col gap-3 p-4">
              <div className="flex min-h-0 flex-1 gap-3">
                <Suspense fallback={<div className="min-w-0 flex-1" />}>
                  <ShaderCode
                    key={path}
                    path={path}
                    value={source}
                    onChange={edit}
                    errors={errors.filter((error) => error.file === path)}
                    target={target}
                    onReady={ready}
                  />
                </Suspense>
                {test && (
                  <div className="flex w-2/5 items-center justify-center rounded-md bg-black">
                    <canvas
                      ref={canvas}
                      aria-label="Effect preview"
                      className="max-h-full max-w-full"
                      style={{ aspectRatio: `${document.width}/${document.height}` }}
                      onPointerDown={pointer}
                      onPointerUp={pointer}
                      onPointerMove={pointer}
                      onPointerLeave={() => live.setPointer(0, 0, 0)}
                    />
                  </div>
                )}
              </div>
              <div
                role="status"
                className="scrollbar-styled max-h-28 min-h-12 shrink-0 overflow-y-auto border-t pt-2 text-xs"
              >
                {[failure, live.error].map(
                  (message) =>
                    message && (
                      <p key={message} className="text-destructive">
                        {message}
                      </p>
                    ),
                )}
                {errors.map((error) => (
                  <button
                    key={`${error.file}:${error.line}:${error.message}`}
                    type="button"
                    className="text-destructive block text-left break-words hover:underline"
                    onClick={() => goTo(error)}
                  >
                    {fileLabel(error.file)}
                    {error.line && `:${error.line}`} · {error.message}
                  </button>
                ))}
                {!failure && !live.error && errors.length === 0 && (
                  <p className="text-muted-foreground">{status}</p>
                )}
              </div>
            </div>
          </div>
          <footer className="flex items-center gap-2 border-t px-5 py-3">
            <Button
              size="sm"
              variant="outline"
              disabled={!canTest}
              onClick={() => (test ? setTest(null) : run(Date.now()))}
            >
              {test ? <Square /> : <Play />}
              {test ? 'Stop' : 'Test'}
            </Button>
            {test && changed.some((draft) => !test.draft.files?.some(sameFile(draft))) && (
              <Button size="sm" variant="outline" onClick={() => run(Date.now())}>
                <Play />
                Test changes
              </Button>
            )}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="sm" variant="ghost" disabled={path.endsWith('.json')}>
                  Insert
                  <ChevronDown />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="start"
                // Focus goes to what was inserted
                onCloseAutoFocus={(event) => event.preventDefault()}
              >
                {SHADER_SNIPPETS.map(({ title, items, textures }) => (
                  <DropdownMenuSub key={title}>
                    <DropdownMenuSubTrigger>{title}</DropdownMenuSubTrigger>
                    <DropdownMenuSubContent>
                      {items.map(({ label, text }) => (
                        <DropdownMenuItem
                          key={label}
                          onSelect={() => insert?.text(text(snippetNumber(source, textures)))}
                        >
                          {label}
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuSubContent>
                  </DropdownMenuSub>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
            <Button size="sm" variant="ghost" className="ml-auto" onClick={requestClose}>
              Cancel
            </Button>
            <Button size="sm" disabled={changed.length === 0 || saving} onClick={() => void save()}>
              Save effect
            </Button>
          </footer>
        </DialogContent>
      </Dialog>
      <ConfirmDiscard
        open={discarding}
        title="Discard effect changes?"
        onCancel={() => setDiscarding(false)}
        onDiscard={onClose}
      />
    </>
  )
}

const sameFile = (one: MakerEffectFile) => (other: MakerEffectFile) =>
  one.path === other.path && one.text === other.text
