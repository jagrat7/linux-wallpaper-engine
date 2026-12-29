import { isMakerGroup, type MakerDocument } from '@wallpaperx/contracts/maker'
import type { MakerParticleSystem } from '@wallpaperx/contracts/maker-particles'
import { SelectControl } from '@/components/settings/controls/select-control'
import type { MakerChange } from '@/hooks/use-maker-editor'
import { changeLayer, layerLabel } from '@/lib/maker'
import { neededLinks, type ParticleLayer } from '@/lib/maker-particles'
import { cn } from '@/lib/utils'
import { InspectorRow } from './inspector-row'
import { PANEL_FIELD } from './number-field'

const SELECT = cn(PANEL_FIELD, 'h-7 w-full max-w-none text-xs')
const NO_LAYER = 'none'

/** Picks the path or picture layer that elements such as Layer path work with. */
export function ParticleLinks({
  document,
  layer,
  system,
  change,
}: {
  document: MakerDocument
  layer: ParticleLayer
  system: MakerParticleSystem
  change: MakerChange
}) {
  const needed = neededLinks(system)
  return (['path', 'image'] as const).map((kind) => {
    if (!needed.has(kind)) return null
    const choices = document.layers.filter(
      (candidate) => candidate.kind === kind && !isMakerGroup(candidate),
    )
    const picked = layer.links?.[kind]
    const label = kind === 'path' ? 'Particle path' : 'Picture layer'
    return (
      <div key={kind}>
        <InspectorRow label={label}>
          {(labelId) => (
            <SelectControl
              options={[
                { label: 'None', value: NO_LAYER },
                ...choices.map((choice) => ({
                  label: layerLabel(choice),
                  value: String(choice.id),
                })),
              ]}
              value={choices.some(({ id }) => id === picked) ? String(picked) : NO_LAYER}
              labelledBy={labelId}
              onChange={(value) =>
                change((current) =>
                  changeLayer(current, layer.id, (own) =>
                    own.kind === 'particle'
                      ? {
                          ...own,
                          links: {
                            ...own.links,
                            [kind]: value === NO_LAYER ? undefined : Number(value),
                          },
                        }
                      : own,
                  ),
                )
              }
              triggerClassName={SELECT}
            />
          )}
        </InspectorRow>
        {choices.length === 0 && (
          <p className="text-muted-foreground px-1 text-xs">
            Add a {kind === 'path' ? 'path' : 'picture'} layer for this system to use.
          </p>
        )}
      </div>
    )
  })
}
