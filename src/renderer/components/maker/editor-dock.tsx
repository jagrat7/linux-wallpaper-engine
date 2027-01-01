import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Boxes, KeySquare, ListTree, Plus, SlidersHorizontal, Trash2, X } from 'lucide-react'
import { useDefaultLayout } from 'react-resizable-panels'
import type { MakerDocument, MakerLayer, MakerProject } from '@wallpaperx/contracts/maker'
import { Button } from '@/components/ui/button'
import { IconButton } from '@/components/ui/icon-button'
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable'
import type { MakerChange } from '@/hooks/use-maker-editor'
import { layerKind, layerLabel } from '@/lib/maker'
import { cn } from '@/lib/utils'
import { LAYER_ICONS } from './layer-icons'
import { HANDLE } from './sidebar-section'
import { UserProperties } from './user-properties'

export const DOCKS = [
  ['assets', 'Assets', Boxes],
  ['properties', 'User properties', SlidersHorizontal],
  ['log', 'Log', ListTree],
  ['timeline', 'Global timeline', KeySquare],
] as const

export type Dock = (typeof DOCKS)[number][0]

const fileOf = (layer: MakerLayer) => {
  switch (layer.kind) {
    case 'image':
      return (
        layer.puppet?.model ?? layer.model ?? (layer.texture && `materials/${layer.texture}.tex`)
      )
    case 'model':
      return layer.model
    case 'particle':
      return layer.file ?? layer.preset
    case 'sound':
      return layer.sound
    case 'text':
      return layer.font
  }
}

const entry = (message: string, error = false) => ({ message, error, at: new Date() })

/** Keep save and import messages available after a transient notification closes. */
export function useEditorLog(project: MakerProject, message: string | null, error: string | null) {
  const [lines, setLines] = useState(() => [entry('Opened ' + project.document.title)])
  const append = (message: string, error = false) =>
    setLines((current) => [entry(message, error), ...current.slice(0, 99)])
  const savedAt = useRef(project.updatedAt)
  useEffect(() => {
    if (savedAt.current === project.updatedAt) return
    savedAt.current = project.updatedAt
    append('Saved ' + project.document.title)
  }, [project.updatedAt, project.document.title])
  useEffect(() => {
    if (message) append(message)
  }, [message])
  useEffect(() => {
    if (error) append(error, true)
  }, [error])
  return { lines, append, clear: () => setLines([]) }
}

export function EditorDock({
  project,
  dock,
  onDock,
  document,
  change,
  pick,
  browse,
  timeline,
  log,
  children,
}: {
  project: MakerProject
  dock: Dock | null
  onDock: (next: Dock | null) => void
  document: MakerDocument
  change: MakerChange
  pick: (id: number) => void
  browse: () => void
  timeline: ReactNode
  log: ReturnType<typeof useEditorLog>
  children: ReactNode
}) {
  const layout = useDefaultLayout({ id: 'maker-dock', panelIds: ['canvas', 'dock'] })
  const active = DOCKS.find(([id]) => id === dock)
  const files = document.layers.filter(fileOf)
  const bar = (
    <div className="bg-sidebar border-border/65 flex h-9 shrink-0 items-stretch border-t px-1">
      <div
        role="group"
        aria-label="Editor windows"
        className="scrollbar-styled flex flex-1 overflow-x-auto"
      >
        {DOCKS.map(([id, name, Icon]) => (
          <button
            key={id}
            type="button"
            aria-pressed={id === dock}
            onClick={() => onDock(id === dock ? null : id)}
            className="text-muted-foreground hover:text-foreground aria-pressed:border-primary aria-pressed:text-foreground flex shrink-0 items-center gap-1.5 border-t-2 border-transparent px-2 text-xs font-medium"
          >
            <Icon className="size-3.5" />
            {name}
          </button>
        ))}
      </div>
      {dock && (
        <IconButton
          size="sm"
          className="self-center"
          aria-label="Close panel"
          title="Close panel"
          icon={X}
          onClick={() => onDock(null)}
        />
      )}
    </div>
  )
  return (
    <>
      <ResizablePanelGroup
        orientation="vertical"
        className="min-h-0 flex-1"
        defaultLayout={dock ? layout.defaultLayout : undefined}
        onLayoutChanged={dock ? layout.onLayoutChanged : undefined}
      >
        <ResizablePanel id="canvas" minSize="8rem" className="flex min-h-0 flex-col p-3">
          {children}
        </ResizablePanel>
        {active && (
          <>
            <ResizableHandle aria-label="Resize bottom panel" className={HANDLE} />
            <ResizablePanel
              id="dock"
              minSize="7rem"
              defaultSize="36%"
              maxSize="70%"
              className="bg-sidebar flex h-full min-h-0 flex-col"
            >
              {bar}
              <section
                className="scrollbar-styled min-h-0 flex-1 overflow-auto"
                aria-label={active[1]}
              >
                {dock === 'timeline' && timeline}
                {dock === 'properties' && (
                  <UserProperties project={project} document={document} change={change} />
                )}
                {dock === 'log' && (
                  <div className="px-3 pb-3 text-xs">
                    <div className="flex justify-end">
                      <IconButton
                        size="sm"
                        icon={Trash2}
                        aria-label="Clear log"
                        title="Clear log"
                        onClick={log.clear}
                      />
                    </div>
                    {log.lines.map(({ at, message, error }, index) => (
                      <div
                        key={index}
                        className={cn('flex gap-2 py-1', error && 'text-destructive')}
                      >
                        <time className="text-muted-foreground shrink-0 tabular-nums">
                          {at.toLocaleTimeString()}
                        </time>
                        <span className="break-all">{message}</span>
                      </div>
                    ))}
                  </div>
                )}
                {dock === 'assets' && (
                  <div className="p-2 text-xs">
                    <Button size="xs" variant="outline" className="mb-2" onClick={browse}>
                      <Plus />
                      Browse assets
                    </Button>
                    {!files.length && (
                      <p className="text-muted-foreground p-2">
                        Files used by the scene will appear here.
                      </p>
                    )}
                    {files.map((layer) => {
                      const Icon = LAYER_ICONS[layerKind(layer)]
                      return (
                        <button
                          type="button"
                          key={layer.id}
                          onClick={() => pick(layer.id)}
                          className="group/layer hover:bg-accent flex w-full items-center gap-2 rounded px-2 py-1.5"
                        >
                          <Icon className="size-3.5 shrink-0" />
                          <span className="truncate">{layerLabel(layer)}</span>
                          <span className="text-muted-foreground group-hover/layer:text-foreground ml-auto truncate">
                            {fileOf(layer)}
                          </span>
                        </button>
                      )
                    })}
                  </div>
                )}
              </section>
            </ResizablePanel>
          </>
        )}
      </ResizablePanelGroup>
      {!dock && bar}
    </>
  )
}
