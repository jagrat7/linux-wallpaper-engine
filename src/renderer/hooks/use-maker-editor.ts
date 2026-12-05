import { useRef, useState } from 'react'
import type { MakerDocument, MakerProject } from '../../shared/constants/maker'
import { trpc } from '@/lib/trpc'

// Long enough that a slider drag saves once, short enough that the preview feels live
const SAVE_DELAY_MS = 300

/**
 * The document being edited on the Create page. An edit shows at once, is saved a moment
 * later, and the saved project's preview is rendered again.
 */
export function useMakerEditor(project: MakerProject) {
  const utils = trpc.useUtils()
  const [document, setDocument] = useState(project.document)
  const [error, setError] = useState<string | null>(null)
  // The newest document, the save waiting for its delay, and the tail of the saves under way.
  // Refs, because event handlers read and write them between renders
  const latest = useRef(project.document)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const saves = useRef<Promise<unknown>>(Promise.resolve())

  // Goes through the plain client, so a save started just before leaving the page still lands
  const save = () => {
    timer.current = null
    const next = latest.current
    saves.current = saves.current
      .then(() => utils.client.maker.mutate.mutate({ kind: 'save', id: project.id, document: next }))
      .then(
        (result) => {
          setError(result.success ? null : result.error)
          void utils.maker.render.invalidate({ id: project.id })
          void utils.maker.snapshot.invalidate()
        },
        () => setError('The project could not be saved'),
      )
    return saves.current
  }

  /** Saves whatever is still waiting; resolves once the project on disk is current. */
  const flush = () => {
    if (timer.current === null) return saves.current
    clearTimeout(timer.current)
    return save()
  }

  const change = (edit: (document: MakerDocument) => MakerDocument) => {
    const next = edit(latest.current)
    latest.current = next
    setDocument(next)
    if (timer.current !== null) clearTimeout(timer.current)
    timer.current = setTimeout(save, SAVE_DELAY_MS)
  }

  /** Takes a document the service wrote itself, such as after it added a picture. */
  const replace = (next: MakerDocument) => {
    latest.current = next
    setDocument(next)
    void utils.maker.render.invalidate({ id: project.id })
  }

  return { document, error, change, flush, replace }
}
