import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { useAtomSet } from '@effect/atom-react'
import { useBlocker, useNavigate } from '@tanstack/react-router'
import { ArrowLeft, Folder, MonitorOff, Redo2, Replace, Settings2, Undo2 } from 'lucide-react'
import {
  MAKER_MEDIA_EXTENSIONS,
  type MakerAction,
  type MakerProject,
  type MakerSnapshot,
} from '@wallpaperx/contracts/maker'
import { EmptyState } from '@/components/empty-state'
import { ErrorMessage } from '@/components/error-message'
import { Button } from '@/components/ui/button'
import { IconButton } from '@/components/ui/icon-button'
import { useMakerEditor } from '@/hooks/use-maker-editor'
import { pickMedia } from '@/lib/maker'
import { isElectronRenderer } from '@/lib/platform'
import { call, rpcCalls, rpcMutation, useAtomCall } from '@/lib/rpc'
import { ApplyProjectButton } from './apply-project-button'
import { ColorRow } from './color-row'
import { Limits } from './limits'
import { MakerPreview, type PreviewHandle } from './maker-preview'
import { NameField } from './name-field'
import { useEditorView } from './preview-tools'
import { ProjectDialog } from './project-dialog'
import { SaveStatus } from './save-status'
import { SourceNotice } from './source-notice'
import { WebProperties } from './web-properties'

const openExternalAtom = rpcMutation('window.openExternal')
const replaceCalls = rpcCalls((action: Extract<MakerAction, { kind: 'replaceMedia' }>) =>
  call('maker.mutate', action),
)

/** Edits a project that plays a video or a web page: its file, title, preview and settings. */
export function MediaEditor({
  project,
  snapshot,
}: {
  project: MakerProject
  snapshot: MakerSnapshot
}) {
  const navigate = useNavigate()
  const openExternal = useAtomSet(openExternalAtom)
  const replaceMedia = useAtomCall(replaceCalls)
  const editor = useMakerEditor(project)
  const { document, change, flush } = editor
  const view = useEditorView()
  const preview = useRef<PreviewHandle>(null)
  const input = useRef<HTMLInputElement>(null)
  const [settings, setSettings] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const video = document.media?.kind === 'video'
  const playable = video || snapshot.canPlayWeb

  const replace = async (file: File) => {
    setMessage(null)
    setBusy(true)
    try {
      const media = pickMedia(file, 'video')
      // The service changes the document on disk, so every edit must be there first
      if (!(await flush())) throw new Error('The latest edits aren’t saved yet')
      const result = await replaceMedia({ kind: 'replaceMedia', id: project.id, media })
      if (!result.success) throw new Error(result.error)
      if (result.project) editor.replace(result.project.document)
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : 'The video could not be replaced')
    } finally {
      setBusy(false)
    }
  }

  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (settings || busy || !(event.ctrlKey || event.metaKey)) return
    const typing = event.target instanceof HTMLElement && event.target.matches('input, textarea')
    const key = event.key.toLowerCase()
    if (key === 's') void flush()
    else if (typing) return
    else if (key === 'y' || (key === 'z' && event.shiftKey)) editor.redo()
    else if (key === 'z') editor.undo()
    else return
    event.preventDefault()
  })
  useEffect(() => {
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  // Leaving waits for the save. When that fails it stays once, to say so, and the next try leaves
  const warned = useRef(false)
  useBlocker({
    shouldBlockFn: async () => {
      if ((await flush()) || warned.current) return false
      warned.current = true
      setMessage('The latest edits couldn’t be saved. Leave again to lose them.')
      return true
    },
    enableBeforeUnload: false,
  })

  return (
    <div className="flex h-full min-h-0 flex-col" inert={busy}>
      <header className="border-border/65 flex h-12 shrink-0 items-center gap-2 border-b px-3">
        <Button
          size="icon-sm"
          variant="ghost"
          onClick={() => void navigate({ to: '/create' })}
          aria-label="All projects"
          title="All projects"
        >
          <ArrowLeft className="size-4" />
        </Button>
        <div className="w-64 min-w-20 shrink">
          <NameField
            text={document.title}
            label="Title"
            onRename={(title) => change((current) => ({ ...current, title }))}
          />
        </div>
        <SourceNotice document={document} pick={() => undefined} />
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
          {playable && <ApplyProjectButton project={project} flush={flush} />}
        </div>
      </header>
      <ErrorMessage
        message={message}
        setMessage={setMessage}
        className="bg-destructive/10 mx-3 mt-3 mb-0"
      />
      <div className="flex min-h-0 flex-1">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col p-3">
          {playable ? (
            <MakerPreview
              controls={view}
              previewRef={preview}
              project={project}
              width={document.width}
              height={document.height}
              canRender={snapshot.canRender}
              version={editor.version}
              pending={editor.behind}
              onReady={() => undefined}
              onDropImage={(file) => {
                if (video) void replace(file)
              }}
            />
          ) : (
            <EmptyState
              icon={MonitorOff}
              title="This page can’t be shown yet"
              description="Web pages of your own need a newer linux-wallpaperengine. You can edit the project until then."
            />
          )}
        </div>
        <aside
          aria-label="Project"
          className="border-border/65 scrollbar-styled w-80 shrink-0 space-y-5 overflow-y-auto border-l p-3"
        >
          <section className="space-y-2">
            <h2 className="text-sm font-medium">{video ? 'Video' : 'Web page'}</h2>
            <p className="text-muted-foreground truncate text-xs" title={document.media?.file}>
              {document.media?.file}
            </p>
            <div className="flex flex-wrap gap-1">
              {video && (
                <Button size="xs" variant="outline" onClick={() => input.current?.click()}>
                  <Replace />
                  Replace video
                </Button>
              )}
              {isElectronRenderer() && (
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() =>
                    openExternal({
                      url: 'file://' + project.path.split('/').map(encodeURIComponent).join('/'),
                    })
                  }
                >
                  <Folder />
                  Open folder
                </Button>
              )}
            </div>
            {!video && (
              <p className="text-muted-foreground text-xs">
                Edit the page in its folder, then open the project again to see it.
              </p>
            )}
          </section>
          <section className="space-y-2">
            <h2 className="text-sm font-medium">In the library</h2>
            <ColorRow
              label="Scheme color"
              value={document.schemeColor ?? '0 0 0'}
              onChange={(schemeColor) =>
                change((current) => ({ ...current, schemeColor }), { group: 'schemeColor' })
              }
            />
            <Button size="xs" variant="outline" onClick={() => setSettings(true)}>
              <Settings2 />
              Change preview
            </Button>
          </section>
          {!video && (
            <section className="space-y-2">
              <h2 className="text-sm font-medium">Settings</h2>
              <Limits
                limits={document.source?.limits.length ? document.source.limits : undefined}
              />
              <WebProperties document={document} change={change} />
            </section>
          )}
        </aside>
      </div>
      {video && (
        <input
          ref={input}
          type="file"
          aria-label="Video file"
          accept={MAKER_MEDIA_EXTENSIONS.video.join(',')}
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0]
            if (file) void replace(file)
            event.target.value = ''
          }}
        />
      )}
      {settings && (
        <ProjectDialog
          operation={{
            kind: 'settings',
            project,
            document,
            change,
            capture: () => preview.current?.capture(),
          }}
          onClose={() => setSettings(false)}
          flush={flush}
        />
      )}
    </div>
  )
}
