import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { CodeXml, Play, Square, Trash2 } from 'lucide-react'
import {
  makerPreviewUrl,
  type MakerDocument,
  type ScriptConsole,
  type ScriptControl,
} from '@wallpaperx/contracts/maker'
import { Button } from '@/components/ui/button'
import { DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import type { MakerChange } from '@/hooks/use-maker-editor'
import { usePreviewStream } from '@/hooks/use-preview-stream'
import { cn } from '@/lib/utils'
import { withScripts, type ScriptDrafts, type ScriptTarget } from './scene-scripts'
import { ScriptControls } from './script-controls'

// The code editor is large, and only this dialog needs it
const ScriptCode = lazy(() => import('./script-code'))

export interface ScriptEditorProps {
  id: string
  document: MakerDocument
  selected?: number
  canTest: boolean
  /** Whether the renderer runs scripts on HDR and its bloom. */
  followsHdr: boolean
  change: MakerChange
}

const STUCK_MS = 8000
const starter = 'export function update(value) {\n  return value;\n}'
const pulse =
  'export function update(value) {\n  return 0.5 + 0.5 * Math.sin(engine.runtime * 2);\n}'

export function ScriptPanel({
  id,
  document,
  selected,
  canTest,
  targets,
  drafts,
  setDrafts,
  dirty,
  change,
  cancel,
  saved,
}: ScriptEditorProps & {
  targets: ScriptTarget[]
  drafts: ScriptDrafts
  setDrafts: (drafts: ScriptDrafts) => void
  dirty: boolean
  cancel: () => void
  saved: () => void
}) {
  const [current, select] = useState(
    () =>
      targets.find((t) => t.owner === selected && t.source) ??
      targets.find((t) => t.owner === selected) ??
      targets[0],
  )
  const [errors, report] = useState<Record<string, string>>({})
  const [logs, setLogs] = useState<ScriptConsole['logs']>([])
  const [controls, setControls] = useState<Record<string, ScriptControl[]>>({})
  const [test, setTest] = useState<{ document: MakerDocument; url: string } | null>(null)
  const [stuck, setStuck] = useState<string | null>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const code = useRef<HTMLElement>(null)
  const rerun = useRef<ReturnType<typeof setTimeout>>(undefined)
  const live = usePreviewStream(canvas, test?.url ?? null, test?.document)

  const { starting } = live
  useEffect(() => {
    if (!test) return undefined
    let ended = false
    const poll = async () => {
      const response = await fetch(`${test.url}&console`, { cache: 'no-store' })
      const found: ScriptConsole = await response.json()
      if (ended) return
      report(found.errors)
      setLogs(found.logs)
      // Until the scripts have run, the controls of the test before stay
      if (!starting) setControls(found.properties)
    }
    const timer = setInterval(() => void poll().catch(() => undefined), 500)
    return () => {
      ended = true
      clearInterval(timer)
    }
  }, [test, starting])

  const waitingFor = live.starting ? test?.url : undefined
  useEffect(() => {
    if (!waitingFor) return undefined
    const timer = setTimeout(() => setStuck(waitingFor), STUCK_MS)
    return () => clearTimeout(timer)
  }, [waitingFor])

  const source = (target: ScriptTarget) => drafts.sources[target.id] ?? target.source
  const stop = () => {
    clearTimeout(rerun.current)
    setTest(null)
  }
  const edit = (value: string) => {
    stop()
    report(
      Object.fromEntries(
        Object.entries(errors).filter(([module]) => !current.modules.includes(module)),
      ),
    )
    setDrafts({
      ...drafts,
      sources: { ...drafts.sources, [current.id]: value },
      ...(!value.trim() && { picks: { ...drafts.picks, [current.id]: {} } }),
    })
  }
  const pointer = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    live.setPointer(
      (event.clientX - rect.left) / rect.width,
      (event.clientY - rect.top) / rect.height,
      (event.buttons & 3) | 4,
    )
  }
  const run = (from = drafts) => {
    report({})
    setLogs([])
    setTest({
      document: withScripts(document, targets, from),
      url: `${makerPreviewUrl(id, Date.now())}&test=${crypto.randomUUID()}`,
    })
  }
  const set = (next: ScriptDrafts) => {
    setDrafts(next)
    if (!test) return
    // A running test shows the new value once the control settles
    clearTimeout(rerun.current)
    rerun.current = setTimeout(() => run(next), 400)
  }
  // Each material pass runs its own copy of the script and declares the same values
  const declared = controls[current.modules[0]] ?? []
  const undeclared = declared.length === 0 && source(current).includes('createScriptProperties')
  const open = (target?: ScriptTarget) => {
    if (target) select(target)
    requestAnimationFrame(() => code.current?.focus())
  }
  const line = (module: string, message: string, error: boolean, key: string | number) => {
    const target = targets.find((t) => t.modules.includes(module))
    return (
      <button
        key={key}
        type="button"
        className={cn('block text-left break-words hover:underline', error && 'text-destructive')}
        onClick={() => open(target)}
      >
        {target ? target.group + ' / ' + target.label : module} · {message}
      </button>
    )
  }
  return (
    <DialogContent
      className="w-[94vw] max-w-5xl gap-0 overflow-hidden p-0"
      onEscapeKeyDown={(event) => {
        // In a setting's field, Escape drops what was typed
        if (event.target instanceof HTMLInputElement) event.preventDefault()
      }}
    >
      <header className="border-b px-5 py-4">
        <DialogTitle className="flex items-center gap-2">
          <CodeXml className="size-5" />
          SceneScript
        </DialogTitle>
        <DialogDescription className="mt-1">
          Choose a property. Test changes in a temporary preview before saving.
        </DialogDescription>
      </header>
      <div className="grid h-[min(55vh,480px)] grid-cols-[minmax(10rem,23%)_1fr]">
        <div className="scrollbar-styled overflow-y-auto border-r p-2">
          {targets.map((target, index) => (
            <div key={target.id}>
              {targets[index - 1]?.owner !== target.owner && (
                <h3 className="text-muted-foreground px-2 pt-3 pb-1 text-xs font-medium break-words">
                  {target.group}
                </h3>
              )}
              <button
                type="button"
                aria-pressed={current.id === target.id}
                className={cn(
                  'hover:bg-accent flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-sm',
                  current.id === target.id && 'bg-accent text-accent-foreground font-medium',
                )}
                onClick={() => select(target)}
              >
                {target.label}
                {source(target).trim() && (
                  <CodeXml className="text-primary size-4 shrink-0" aria-label="Script attached" />
                )}
              </button>
            </div>
          ))}
        </div>
        <div className="scrollbar-styled flex min-w-0 flex-col gap-3 overflow-y-auto p-4">
          <div className="flex items-center gap-2">
            <h3 className="truncate text-sm font-semibold">
              {current.group} / {current.label}
            </h3>
            <span className="text-muted-foreground text-xs">{current.type}</span>
            {source(current) ? (
              <Button size="xs" variant="ghost" className="ml-auto" onClick={() => edit('')}>
                <Trash2 />
                Remove
              </Button>
            ) : (
              <Button
                size="xs"
                variant="outline"
                className="ml-auto"
                onClick={() => {
                  edit(current.key === 'alpha' ? pulse : starter)
                  code.current?.focus()
                }}
              >
                {current.key === 'alpha' ? 'Insert pulse' : 'Insert update'}
              </Button>
            )}
          </div>
          <div className="flex min-h-32 flex-1 gap-3">
            <Suspense fallback={<div className="min-w-0 flex-1" />}>
              <ScriptCode
                key={current.id}
                focusRef={code}
                value={source(current)}
                onChange={edit}
                valueType={current.type.split(' ')[0]}
                hint={starter}
              />
            </Suspense>
            {test && (
              <div className="flex w-2/5 items-center justify-center rounded-md bg-black">
                <canvas
                  ref={canvas}
                  className="max-h-full max-w-full"
                  style={{ aspectRatio: document.width + '/' + document.height }}
                  onPointerDown={pointer}
                  onPointerUp={pointer}
                  onPointerMove={pointer}
                  onPointerLeave={() => live.setPointer(0, 0, 0)}
                />
              </div>
            )}
          </div>
          {source(current) && declared.length > 0 && (
            <ScriptControls
              controls={declared}
              values={drafts.picks[current.id] ?? current.values}
              change={(values) =>
                set({ ...drafts, picks: { ...drafts.picks, [current.id]: values } })
              }
              exposed={(name) => {
                const draft = drafts.exposed[current.id]?.[name]
                return draft === undefined ? name in current.bindings : draft !== null
              }}
              expose={(control, on) => {
                const { [control.name]: _draft, ...own } = drafts.exposed[current.id] ?? {}
                // Back to how it was saved, so there is nothing to change
                const same = on === control.name in current.bindings
                const next = same ? own : { ...own, [control.name]: on ? control : null }
                setDrafts({ ...drafts, exposed: { ...drafts.exposed, [current.id]: next } })
              }}
            />
          )}
          {undeclared && (
            <p className="text-muted-foreground text-xs">
              {live.showing && test && !live.starting
                ? 'No script settings reported. They need a newer linux-wallpaperengine.'
                : 'Test scripts to load this script’s settings.'}
            </p>
          )}
          <div className="flex max-h-36 min-h-20 shrink-0 flex-col border-t pt-3 text-xs">
            <h3 className="mb-2 font-semibold">Console</h3>
            {live.error && (
              <p role="alert" className="text-destructive">
                {live.error}
              </p>
            )}
            {Object.entries(errors).map(([module, message]) => line(module, message, true, module))}
            {/* Reversed twice, so it opens at the newest line and stays there */}
            <div className="scrollbar-styled flex min-h-0 flex-col-reverse items-start overflow-y-auto">
              {logs
                .map((log, index) => line(log.module, log.message, log.error, index))
                .toReversed()}
            </div>
            {!live.error && !logs.length && Object.keys(errors).length === 0 && (
              <p className="text-muted-foreground">
                {!canTest
                  ? 'Testing needs the app window and linux-wallpaperengine 1.4.0 or later.'
                  : !test
                    ? 'Test scripts to see errors and console.log output here.'
                    : live.starting
                      ? stuck === test.url
                        ? 'Still no picture. A script may be stuck in a loop.'
                        : 'Starting preview…'
                      : 'Running · No errors reported'}
              </p>
            )}
          </div>
        </div>
      </div>
      <footer className="flex items-center gap-2 border-t px-5 py-3">
        <Button
          size="sm"
          variant="outline"
          disabled={!canTest}
          onClick={() => (test ? stop() : run())}
        >
          {test ? (
            <>
              <Square />
              Stop
            </>
          ) : (
            <>
              <Play />
              Test scripts
            </>
          )}
        </Button>
        <Button size="sm" variant="ghost" className="ml-auto" onClick={cancel}>
          Cancel
        </Button>
        <Button
          size="sm"
          disabled={!dirty}
          onClick={() => {
            change((value) => withScripts(value, targets, drafts))
            saved()
          }}
        >
          Save scripts
        </Button>
      </footer>
    </DialogContent>
  )
}
