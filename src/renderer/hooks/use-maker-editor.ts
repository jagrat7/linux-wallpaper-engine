import { useRef, useState } from 'react'
import type { MakerDocument, MakerProject } from '@wallpaperx/contracts/maker'
import { invalidate, rpcCall } from '@/lib/rpc'

const SAVE_DELAY_MS = 300

/** Applies an edit to the document being edited; the editor shows it and saves it. */
export type MakerChange = (edit: (document: MakerDocument) => MakerDocument) => void

/**
 * The document being edited on the Create page. An edit shows at once, is saved a moment
 * later, and the saved project's preview is rendered again. Saves run one after another and
 * keep running after the page closes, so leaving the editor never drops an edit.
 */
export function useMakerEditor(project: MakerProject) {
  const [document, setDocument] = useState(project.document)
  const [error, setError] = useState<string | null>(null)
  // An edit waits for its save, or a save is on its way to disk
  const [saving, setSaving] = useState(false)
  const latest = useRef(project.document)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const saves = useRef<Promise<unknown>>(Promise.resolve())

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
        },
        () => setError('The project could not be saved'),
      )
      .finally(() => {
        // Only the save of the newest edit settles the editor; an older one has a successor
        if (timer.current === null && latest.current === next) setSaving(false)
      })
    return saves.current
  }

  /** Saves whatever is still waiting; resolves once the project on disk is current. */
  const flush = () => {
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

  const change: MakerChange = (edit) => {
    const next = edit(latest.current)
    if (next === latest.current) return
    latest.current = next
    setDocument(next)
    setSaving(true)
    if (timer.current !== null) clearTimeout(timer.current)
    timer.current = setTimeout(save, SAVE_DELAY_MS)
  }

  /** Takes a document the service wrote itself, such as after it added a picture. */
  const replace = (next: MakerDocument) => {
    latest.current = next
    setDocument(next)
    void invalidate('maker.render', { id: project.id })
    void invalidate('maker.snapshot')
  }

  return { document, error, saving, change, flush, retry, replace }
}
