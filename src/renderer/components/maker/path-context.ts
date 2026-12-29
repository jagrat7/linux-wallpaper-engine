import { createContext } from 'react'
import type { MakerDocument, MakerLayer, MakerTurnableLayer } from '@wallpaperx/contracts/maker'
import type { MakerChange } from '@/hooks/use-maker-editor'
import { changeLayer } from '@/lib/maker'
import { syncShared } from '@/lib/maker-shared-animations'
import { PANEL_FIELD } from './number-field'

/** The path being edited in the scene, and what the installed renderer can do with one. */
export const PathContext = createContext<{
  editing: boolean
  edit: (id?: number) => void
  index: number
  pick: (index: number) => void
  timeline: () => void
  /** Whether the installed renderer bends layers and plays keys on a path's points. */
  supported: boolean
}>({
  supported: false,
  editing: false,
  edit: () => {},
  index: 0,
  pick: () => {},
  timeline: () => {},
})

export const PATH_FIELD = PANEL_FIELD + ' h-7 w-full max-w-none text-xs'

export interface PathUserProps {
  document: MakerDocument
  layer: MakerTurnableLayer
  change: MakerChange
}

/** What the sections of a layer that uses a path share: the paths there are and editing the layer. */
export function pathUser({ document, layer, change }: PathUserProps) {
  const paths = document.layers.filter((item) => item.kind === 'path')
  return {
    paths,
    update: (edit: (item: MakerTurnableLayer) => MakerLayer, group?: string) =>
      change(
        (current) => {
          const next = changeLayer(current, layer.id, (item) =>
            item.kind === layer.kind ? edit(item) : item,
          )
          return syncShared(next, layer.id)
        },
        { group },
      ),
  }
}
