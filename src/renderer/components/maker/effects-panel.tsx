import { useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { motion } from 'framer-motion'
import { Plus } from 'lucide-react'
import { findMakerEffect, type MakerLayer } from '@wallpaperx/contracts/maker'
import { Button } from '@/components/ui/button'
import { Sortable } from '@/components/ui/sortable'
import type { MakerChange } from '@/hooks/use-maker-editor'
import { changeEffect, removeEffect, reorderEffects } from '@/lib/maker'
import { EffectSettings } from './effect-settings'
import { EffectTile } from './effect-tile'
import { InspectorSection } from './inspector-section'

type ImageLayer = Extract<MakerLayer, { kind: 'image' }>

interface EffectsPanelProps {
  layer: ImageLayer
  change: MakerChange
  /** Opens the effect palette in the side panel. */
  onBrowse: () => void
  /** Why no effect can be added, when none can. */
  unavailable?: string
}

/**
 * The effects of an image layer as tiles, first applied first: add one from the palette, drag
 * to reorder, and open one to tune it below. An effect that appears, added from the palette or
 * brought back by undo, opens and takes focus.
 */
export function EffectsPanel({ layer, change, onBrowse, unavailable }: EffectsPanelProps) {
  const ids = layer.effects.map((effect) => effect.id)
  const [openId, setOpenId] = useState<number | null>(ids[0] ?? null)
  const [known, setKnown] = useState(ids)
  const [focusId, setFocusId] = useState<number | null>(null)
  const root = useRef<HTMLDivElement>(null)
  const open = layer.effects.find((effect) => effect.id === openId)

  if (ids.join() !== known.join()) {
    const added = ids.filter((id) => !known.includes(id))
    setKnown(ids)
    if (added.length === 1) {
      setOpenId(added[0])
      setFocusId(added[0])
    }
  }

  const toggle = (effectId: number) =>
    change((document) =>
      changeEffect(document, layer.id, effectId, (effect) => ({
        ...effect,
        visible: !effect.visible,
      })),
    )

  const remove = (effectId: number) => {
    const index = layer.effects.findIndex((effect) => effect.id === effectId)
    const effect = layer.effects[index]
    if (effectId === openId) {
      setOpenId((layer.effects[index + 1] ?? layer.effects[index - 1])?.id ?? null)
    }
    flushSync(() =>
      change((document) => removeEffect(document, layer.id, effectId), {
        removed: findMakerEffect(effect?.effect ?? '')?.name ?? 'Effect',
      }),
    )
    // Focus moves to the tile that took its place, or to Add once none is left
    const tiles = root.current?.querySelectorAll<HTMLElement>('[data-slot="icon-tile"]') ?? []
    const next = tiles[Math.min(index, tiles.length - 1)]
    ;(next ?? root.current?.querySelector<HTMLElement>('[data-effects-add]'))?.focus()
  }

  return (
    <div ref={root} className="contents">
      <InspectorSection
        title="Effects"
        count={layer.effects.length || undefined}
        action={
          layer.effects.length > 0 && (
            <Button
              size="xs"
              variant="ghost"
              onClick={onBrowse}
              disabled={unavailable !== undefined}
              title={unavailable}
              data-effects-add
            >
              <Plus />
              Add
            </Button>
          )
        }
      >
        {layer.effects.length === 0 ? (
          <div className="space-y-2">
            <button
              type="button"
              onClick={onBrowse}
              disabled={unavailable !== undefined}
              data-effects-add
              className="text-muted-foreground hover:text-foreground hover:border-foreground/40 focus-visible:ring-ring/50 border-border flex w-full items-center justify-center gap-2 rounded-lg border border-dashed py-5 text-xs transition-colors outline-none focus-visible:ring-2 disabled:pointer-events-none disabled:opacity-50"
            >
              <Plus className="size-4" aria-hidden />
              Add effect
            </button>
            {unavailable && <p className="text-muted-foreground text-xs">{unavailable}</p>}
          </div>
        ) : (
          <Sortable
            orientation="grid"
            value={layer.effects.map((effect) => String(effect.id))}
            onValueChange={(order) =>
              change((document) => reorderEffects(document, layer.id, order))
            }
            className="grid grid-cols-5 gap-0.5"
          >
            {layer.effects.map((instance) => (
              <EffectTile
                key={instance.id}
                instance={instance}
                open={instance.id === open?.id}
                // A tile that just appeared takes focus as it mounts
                autoFocus={instance.id === focusId}
                onSelect={() => setOpenId(instance.id === open?.id ? null : instance.id)}
                onToggle={() => toggle(instance.id)}
                onRemove={() => remove(instance.id)}
              />
            ))}
          </Sortable>
        )}

        {open && (
          <motion.div
            key={open.id}
            className="mt-2"
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.14 }}
          >
            <EffectSettings
              layerId={layer.id}
              instance={open}
              change={change}
              onToggle={() => toggle(open.id)}
              onRemove={() => remove(open.id)}
            />
          </motion.div>
        )}
      </InspectorSection>
    </div>
  )
}
