import { useState } from 'react'
import {
  findMakerEffect,
  makerLayerEffects,
  takesMakerEffects,
  type MakerAction,
  type MakerDocument,
  type MakerEffectFile,
  type MakerLayer,
  type MakerProject,
  type MakerSnapshot,
} from '@wallpaperx/contracts/maker'
import { addEffect, changeEffect } from '@/lib/maker'
import { isElectronRenderer } from '@/lib/platform'
import { call, rpcCalls, useAtomCall } from '@/lib/rpc'
import { EffectEditor } from './effect-editor'
import { EffectImportDialog } from './effect-import-dialog'
import { NewEffectDialog } from './new-effect-dialog'

type EffectAction = Extract<MakerAction, { kind: 'addEffect' | 'editEffect' | 'findEffects' }>
const effectCalls = rpcCalls((action: EffectAction) => call('maker.mutate', action))

const NOT_ADDED = 'The effect could not be added'

type Open =
  | { kind: 'new' | 'import' }
  | { kind: 'edit'; effect: string; files: readonly MakerEffectFile[] }

interface OwnEffectOptions {
  project: MakerProject
  snapshot: MakerSnapshot
  document: MakerDocument
  /** The picked layer, which a new effect goes on. */
  layer: MakerLayer | null
  /** Saves the edits still waiting, as adding an effect builds on the document on disk. */
  flush: () => Promise<boolean>
  /** Takes the document the service wrote. */
  replace: (document: MakerDocument) => void
  change: (edit: (document: MakerDocument) => MakerDocument) => void
  /** Picks an effect just put on a layer. */
  pick: (layerId: number, effectId: number) => void
  report: (message: string | null) => void
}

/** Writing, importing and editing the project's own effects, and the dialogs for it. */
export function useOwnEffects({
  project: { id },
  snapshot,
  document,
  layer,
  flush,
  replace,
  change,
  pick,
  report,
}: OwnEffectOptions) {
  const [dialog, setDialog] = useState<Open | null>(null)
  const mutate = useAtomCall(effectCalls)
  const run = async (action: EffectAction) => {
    if (action.kind !== 'findEffects' && !(await flush())) return 'The project could not be saved'
    const result = await mutate(action).catch(() => null)
    if (!result?.success) return result?.error ?? NOT_ADDED
    if (result.project) replace(result.project.document)
    return result
  }

  const edit = async (effect: string) => {
    const result = await run({ kind: 'editEffect', id, effect })
    if (typeof result === 'string') report(result)
    else setDialog({ kind: 'edit', effect, files: result.files ?? [] })
  }

  // Puts an effect just added on the picked layer, where its settings show
  const place = (effect: string) => {
    if (!layer || !takesMakerEffects(layer)) return
    change((current) => {
      const next = addEffect(current, layer.id, effect)
      const added = next.layers.find((candidate) => candidate.id === layer.id)
      const instance = added && makerLayerEffects(added).at(-1)
      if (instance) pick(layer.id, instance.id)
      return next
    })
  }

  const context = {
    effects: document.effects ?? [],
    open: (kind: 'new' | 'import') => setDialog({ kind }),
    edit: async (effect: string, instance: { layerId: number; id: number }) => {
      report(null)
      if (document.effects?.some((own) => own.id === effect)) return edit(effect)
      const name = `${findMakerEffect(effect)?.name ?? effect} copy`
      const result = await run({ kind: 'addEffect', id, name, from: { effect } })
      if (typeof result === 'string' || !result.effect) {
        return report(typeof result === 'string' ? result : NOT_ADDED)
      }
      const copy = result.effect
      change((current) =>
        changeEffect(current, instance.layerId, instance.id, (own) => ({ ...own, effect: copy })),
      )
      return edit(copy)
    },
  }

  const editing = dialog?.kind === 'edit' ? dialog : null
  const definition = editing && findMakerEffect(editing.effect, document.effects)
  // A test shows the effect even when no layer has it yet, or has it hidden
  const tested = (effect: string): MakerDocument => {
    const shown = document.layers.some((candidate) =>
      makerLayerEffects(candidate).some((own) => own.effect === effect && own.visible),
    )
    const target = [layer, ...document.layers.toReversed()].find(
      (candidate) => candidate?.visible && takesMakerEffects(candidate),
    )
    return shown || !target ? document : addEffect(document, target.id, effect)
  }
  const close = () => setDialog(null)

  const dialogs = (
    <>
      {dialog?.kind === 'new' && (
        <NewEffectDialog
          onClose={close}
          onCreate={async (name) => {
            const result = await run({ kind: 'addEffect', id, name, from: { effect: '_empty' } })
            if (typeof result === 'string' || !result.effect)
              return typeof result === 'string' ? result : NOT_ADDED
            place(result.effect)
            await edit(result.effect)
            return null
          }}
        />
      )}
      {dialog?.kind === 'import' && (
        <EffectImportDialog
          onClose={close}
          find={async (folder) => {
            const result = await run({ kind: 'findEffects', folder })
            return typeof result === 'string' ? result : (result.found ?? [])
          }}
          onImport={async ({ path }) => {
            const result = await run({ kind: 'addEffect', id, from: { path } })
            return typeof result === 'string' ? result : null
          }}
        />
      )}
      {editing && definition && (
        <EffectEditor
          projectId={id}
          definition={definition}
          files={editing.files}
          document={tested(editing.effect)}
          canTest={snapshot.canStream && isElectronRenderer()}
          canReportErrors={snapshot.canReportShaders}
          onClose={close}
          onSave={async (files) => {
            const result = await run({ kind: 'editEffect', id, effect: editing.effect, files })
            return typeof result === 'string' ? result : null
          }}
        />
      )}
    </>
  )
  return { context, dialogs, open: dialog !== null }
}
