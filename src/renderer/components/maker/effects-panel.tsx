import { useState } from 'react'
import { Sparkles } from 'lucide-react'
import { nextMakerId, type MakerLayer } from '@wallpaperx/contracts/maker'
import { Sortable } from '@/components/ui/sortable'
import type { MakerChange } from '@/hooks/use-maker-editor'
import { addEffect, reorderEffects } from '@/lib/maker'
import { AddEffectMenu } from './add-effect-menu'
import { EffectCard } from './effect-card'

type ImageLayer = Extract<MakerLayer, { kind: 'image' }>

interface EffectsPanelProps {
  layer: ImageLayer
  change: MakerChange
  /** Effects copy their files from Wallpaper Engine's assets; without them none can be added. */
  disabled?: boolean
}

/** The effects of an image layer, top of the stack applied last: add, order, toggle and tune them. */
export function EffectsPanel({ layer, change, disabled }: EffectsPanelProps) {
  // The effect just added opens; the others keep whatever the user left them at
  const [opened, setOpened] = useState<number | null>(null)

  return (
    <section className="space-y-2" aria-label="Effects">
      <div className="flex items-center justify-between">
        <h3 className="text-muted-foreground text-xs font-semibold tracking-wide uppercase">
          Effects
        </h3>
        <AddEffectMenu
          disabled={disabled}
          onAdd={(effect) =>
            change((document) => {
              // addEffect gives the new effect the document's next id
              setOpened(nextMakerId(document))
              return addEffect(document, layer.id, effect)
            })
          }
        />
      </div>

      {layer.effects.length === 0 ? (
        <p className="text-muted-foreground border-border flex items-center justify-center gap-2 rounded-lg border border-dashed py-6 text-xs">
          <Sparkles className="size-3.5" aria-hidden />
          No effects
        </p>
      ) : (
        <Sortable
          value={layer.effects.map((effect) => String(effect.id))}
          onValueChange={(ids) => change((document) => reorderEffects(document, layer.id, ids))}
          className="gap-1.5"
        >
          {layer.effects.map((instance) => (
            <EffectCard
              key={instance.id}
              layerId={layer.id}
              instance={instance}
              change={change}
              defaultOpen={opened === instance.id || layer.effects.length === 1}
            />
          ))}
        </Sortable>
      )}
    </section>
  )
}
