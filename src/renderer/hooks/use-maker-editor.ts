import type { MakerCameraPose } from '@wallpaperx/contracts/maker-space'
import type { MakerPlayhead } from '@wallpaperx/contracts/maker-animation'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { useAtomSet } from '@effect/atom-react'
import { Effect } from 'effect'
import {
  MAKER_PREVIEW_FPS,
  type MakerAction,
  type MakerDocument,
  type MakerProject,
} from '@wallpaperx/contracts/maker'
import { isElectronRenderer } from '@/lib/platform'
import { call, invalidateAtom, refetch, rpcAction, rpcMutation } from '@/lib/rpc'

const SAVE_DELAY_MS = 300
// Edits to the same thing closer together than this are one undo step, such as a word typed or
// a run of arrow-key nudges. A pointer gesture, such as a drag, is one step however long it takes
const UNDO_GROUP_MS = 1000
const UNDO_LIMIT = 100
// How long the notice of a removal offers to undo it
const REMOVED_NOTICE_MS = 6000

// An editor saves and previews through atoms of its own: its saves run one after another and its
// previews too, and the saves a closed editor left running never answer the next one's
const makeSaveAtom = () =>
  rpcAction((save: Extract<MakerAction, { kind: 'save' }>, get) =>
    Effect.tap(call('maker.mutate', save), (result) =>
      result.success
        ? Effect.forkDetach(refetch(get.registry, ['maker.render'], { input: { id: save.id } }))
        : Effect.void,
    ),
  )
const makePreviewAtom = () => rpcMutation('maker.mutate')

// A document the service wrote itself is a new version of the project and its preview
const refreshProjectAtom = rpcAction((id: MakerProject['id'], get) =>
  Effect.all(
    [
      refetch(get.registry, ['maker.render'], { input: { id } }),
      refetch(get.registry, ['maker.snapshot']),
    ],
    { concurrency: 'unbounded', discard: true },
  ),
)

/**
 * Applies an edit to the document being edited; the editor shows it and saves it. Every edit is
 * its own undo step, except edits to the same `group` in one pointer gesture, such as a slider
 * or a layer dragged, or in quick succession, such as typing. `removed` names what the edit took away, so the editor can offer it back.
 * A `quiet` one is saved without an undo step of its own.
 */
export type MakerChange = (
  edit: (document: MakerDocument) => MakerDocument,
  options?: { removed?: string; group?: string; quiet?: boolean },
) => void

interface History {
  past: MakerDocument[]
  future: MakerDocument[]
  /** The group the newest undo step belongs to, the pointer gesture it began in, and when it
   * last took an edit. */
  group?: string
  gesture: number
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
  const [version, setVersion] = useState(0)
  // Whether the running preview took the newest edit sent to it
  const [shownLive, setShownLive] = useState(true)
  const sending = useRef(false)
  const frame = useRef<MakerPlayhead>(0)
  // Where the preview is looked at from, when not from the scene's own view
  const view = useRef<MakerCameraPose | null>(null)
  const previewPending = useRef(false)
  const latest = useRef(project.document)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const saves = useRef<Promise<boolean>>(Promise.resolve(true))
  // The newest edit has no save that ended yet, as `saving` says from the next render on
  const unsaved = useRef(false)
  const history = useRef<History>({ past: [], future: [], gesture: 0, at: 0 })
  // Each press of a pointer starts a gesture; edits made while it is held join one undo step
  const pointer = useRef({ gesture: 0, down: false })
  const [steps, setSteps] = useState({ undo: 0, redo: 0 })
  const [saveAtom] = useState(makeSaveAtom)
  const [previewAtom] = useState(makePreviewAtom)
  const sendSave = useAtomSet(saveAtom, { mode: 'promise' })
  const sendPreview = useAtomSet(previewAtom, { mode: 'promise' })
  const refreshProjects = useAtomSet(invalidateAtom, { mode: 'promise' })
  const refreshProject = useAtomSet(refreshProjectAtom, { mode: 'promise' })

  const save = () => {
    timer.current = null
    const next = latest.current
    const saved = saves.current
      .then(() => sendSave({ kind: 'save', id: project.id, document: next }))
      .then(
        async (result) => {
          setError(result.success ? null : result.error)
          if (result.success && !result.live) setVersion((current) => current + 1)
          // Saving lasts until the project's new version is known, so the preview's restart
          // follows straight on and the editor never looks caught up in between
          await refreshProjects(['maker.snapshot']).catch(() => undefined)
          return result.success
        },
        () => {
          setError('The project could not be saved')
          return false
        },
      )
      .finally(() => {
        // Only the last save settles the editor; an older one has a successor, even one that saves
        // the same document again, as an undo does
        if (timer.current !== null || saves.current !== saved) return
        unsaved.current = false
        setSaving(false)
        setShownLive(true)
      })
    saves.current = saved
    return saved
  }

  const showLatestLive = async () => {
    // Coalesce seeks, edits and stream restarts while a preview request is in flight.
    previewPending.current = true
    if (sending.current) return
    sending.current = true
    while (previewPending.current) {
      previewPending.current = false
      const action = {
        kind: 'preview',
        frame: frame.current,
        view: view.current,
        id: project.id,
        document: latest.current,
      } as const
      const result = await sendPreview(action).catch(() => null)
      setShownLive(result?.success === true && result.live === true)
      await new Promise((resolve) => setTimeout(resolve, 1000 / MAKER_PREVIEW_FPS))
    }
    sending.current = false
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
    unsaved.current = true
    setSaving(true)
    return save()
  }

  // Shows a document and saves it soon
  const show = (next: MakerDocument) => {
    latest.current = next
    setDocument(next)
    unsaved.current = true
    setSaving(true)
    void showLatestLive()
    if (timer.current !== null) clearTimeout(timer.current)
    timer.current = setTimeout(save, SAVE_DELAY_MS)
  }

  const record = (previous: MakerDocument, group?: string) => {
    const now = Date.now()
    const { past } = history.current
    const { gesture, down } = pointer.current
    const joins =
      group !== undefined &&
      group === history.current.group &&
      gesture === history.current.gesture &&
      (down || now - history.current.at < UNDO_GROUP_MS) &&
      past.length > 0
    history.current = {
      past: joins ? past : [...past, previous].slice(-UNDO_LIMIT),
      future: [],
      group,
      gesture,
      at: now,
    }
    setSteps({ undo: history.current.past.length, redo: 0 })
  }

  const change: MakerChange = (edit, options) => {
    const previous = latest.current
    const next = edit(previous)
    if (next === previous) return
    if (options?.quiet) return show(next)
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
      gesture: pointer.current.gesture,
      at: 0,
    }
    setSteps({ undo: history.current.past.length, redo: history.current.future.length })
    setRemoved(null)
    show({
      ...target,
      // An effect's definition goes with its files, which are not undone
      effects: current.effects,
      // The view stays where the user looks from
      ...(target.space && current.space && { space: current.space }),
    })
  }

  // The app window stays open until the newest edit is saved, then closes; when the save fails it
  // stays, showing why, and the next close goes through. Main lets a reload past this (main.ts).
  // A browser tab would ask the user instead, so there the save is only sent
  const onBeforeUnload = useEffectEvent((event: BeforeUnloadEvent) => {
    // A field takes what was typed into it when it loses focus
    const { activeElement } = window.document
    if (activeElement instanceof HTMLElement) activeElement.blur()
    if (!unsaved.current) return
    if (!isElectronRenderer()) {
      void flush()
      return
    }
    event.preventDefault()
    void flush().then((saved) => {
      if (saved) window.close()
    })
  })
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    const press = () => {
      pointer.current = { gesture: pointer.current.gesture + 1, down: true }
    }
    const release = () => {
      pointer.current = { ...pointer.current, down: false }
    }
    window.addEventListener('pointerdown', press, { capture: true, signal })
    window.addEventListener('pointerup', release, { capture: true, signal })
    window.addEventListener('pointercancel', release, { capture: true, signal })
    window.addEventListener('beforeunload', onBeforeUnload, { signal })
    return () => controller.abort()
  }, [])

  /**
   * Takes a document the service wrote itself, such as after it added a picture. What only changed
   * the project's own effects is no undo step.
   */
  const replace = (next: MakerDocument) => {
    const layers = JSON.stringify(next.layers) !== JSON.stringify(latest.current.layers)
    if (layers) record(latest.current)
    // The notice's Undo would now undo this instead of the removal it names
    setRemoved(null)
    latest.current = next
    setDocument(next)
    setVersion((current) => current + 1)
    void refreshProject(project.id)
  }

  return {
    document,
    error,
    saving,
    /** Counts the preview's starts: an edit it cannot show while it plays adds one. */
    version,
    /** An edit is on its way that the running preview does not show. */
    behind: saving && !shownLive,
    change,
    seek: (position: MakerPlayhead) => {
      frame.current = position
      void showLatestLive()
    },
    look: (pose: MakerCameraPose | null) => {
      if (pose === view.current) return
      view.current = pose
      void showLatestLive()
    },
    restoreFrame: () => {
      if (frame.current !== 0 || view.current) void showLatestLive()
    },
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
