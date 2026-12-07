import { useRef, useState } from 'react'
import type { MakerDocument, MakerProject } from '@wallpaperx/contracts/maker'
import { invalidate, rpcCall } from '@/lib/rpc'

const SAVE_DELAY_MS = 300
// Edits to the same thing closer together than this are one undo step: a slider drag, a word
// typed, a layer dragged
const UNDO_GROUP_MS = 1000
const UNDO_LIMIT = 100
// How long the notice of a removal offers to undo it
const REMOVED_NOTICE_MS = 6000

/**
 * Applies an edit to the document being edited; the editor shows it and saves it. Every edit is
 * its own undo step, except quick edits to the same `group`, such as one slider dragged or one
 * layer moved. `removed` names what the edit took away, so the editor can offer it back.
 */
export type MakerChange = (
  edit: (document: MakerDocument) => MakerDocument,
  options?: { removed?: string; group?: string },
) => void

interface History {
  past: MakerDocument[]
  future: MakerDocument[]
  /** The group the newest undo step belongs to, and when it last took an edit. */
  group?: string
  at: number
}

/**
 * The document being edited on the Create page. An edit shows at once, is saved a moment
 * later, and the saved project's preview is rendered again. Saves run one after another and
 * keep running after the page closes, so leaving the editor never drops an edit. Every edit can
 * be undone and redone while the editor is open.
 */
export function useMakerEditor(project: MakerProject) {
  const [document, setDocument] = useState(project.document)
  const [error, setError] = useState<string | null>(null)
  // An edit waits for its save, or a save is on its way to disk
  const [saving, setSaving] = useState(false)
  // The last removal, so it can be undone from the notice that reports it
  const [removed, setRemoved] = useState<{ label: string; at: number } | null>(null)
  const latest = useRef(project.document)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const saves = useRef<Promise<boolean>>(Promise.resolve(true))
  const history = useRef<History>({ past: [], future: [], at: 0 })
  const [steps, setSteps] = useState({ undo: 0, redo: 0 })

  const save = () => {
    timer.current = null
    const next = latest.current
    saves.current = saves.current
      .then(() => rpcCall('maker.mutate', { kind: 'save', id: project.id, document: next }))
      .then(
        (result) => {
          setError(result.success ? null : result.error)
          if (result.success) void invalidate('maker.render', { id: project.id })
          void invalidate('maker.snapshot')
          return result.success
        },
        () => {
          setError('The project could not be saved')
          return false
        },
      )
      .finally(() => {
        // Only the save of the newest edit settles the editor; an older one has a successor
        if (timer.current === null && latest.current === next) setSaving(false)
      })
    return saves.current
  }

  /** Saves whatever is still waiting; resolves to whether the project on disk is current. */
  const flush = (): Promise<boolean> => {
    if (timer.current === null) return saves.current
    clearTimeout(timer.current)
    return save()
  }

  /** Saves the document again after a save failed. */
  const retry = () => {
    if (timer.current !== null) clearTimeout(timer.current)
    setSaving(true)
    return save()
  }

  // Shows a document and saves it soon
  const show = (next: MakerDocument) => {
    latest.current = next
    setDocument(next)
    setSaving(true)
    if (timer.current !== null) clearTimeout(timer.current)
    timer.current = setTimeout(save, SAVE_DELAY_MS)
  }

  const record = (previous: MakerDocument, group?: string) => {
    const now = Date.now()
    const { past } = history.current
    const joins =
      group !== undefined &&
      group === history.current.group &&
      now - history.current.at < UNDO_GROUP_MS &&
      past.length > 0
    history.current = {
      past: joins ? past : [...past, previous].slice(-UNDO_LIMIT),
      future: [],
      group,
      at: now,
    }
    setSteps({ undo: history.current.past.length, redo: 0 })
  }

  const change: MakerChange = (edit, options) => {
    const previous = latest.current
    const next = edit(previous)
    if (next === previous) return
    record(previous, options?.group)
    if (options?.removed) {
      const notice = { label: options.removed, at: Date.now() }
      setRemoved(notice)
      setTimeout(() => setRemoved((shown) => (shown === notice ? null : shown)), REMOVED_NOTICE_MS)
    } else {
      setRemoved(null)
    }
    show(next)
  }

  const travel = (from: 'past' | 'future') => {
    const { past, future } = history.current
    const source = from === 'past' ? past : future
    const target = source.at(-1)
    if (!target) return
    const current = latest.current
    history.current = {
      past: from === 'past' ? past.slice(0, -1) : [...past, current],
      future: from === 'past' ? [...future, current] : future.slice(0, -1),
      at: 0,
    }
    setSteps({ undo: history.current.past.length, redo: history.current.future.length })
    setRemoved(null)
    show(target)
  }

  /** Takes a document the service wrote itself, such as after it added a picture. */
  const replace = (next: MakerDocument) => {
    record(latest.current)
    latest.current = next
    setDocument(next)
    void invalidate('maker.render', { id: project.id })
    void invalidate('maker.snapshot')
  }

  return {
    document,
    error,
    saving,
    change,
    flush,
    retry,
    replace,
    undo: () => travel('past'),
    redo: () => travel('future'),
    canUndo: steps.undo > 0,
    canRedo: steps.redo > 0,
    /** What the newest edit removed, for a few seconds or until another edit or an undo. */
    removed,
  }
}
