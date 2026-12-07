import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { nextMakerId, type MakerLayer } from '@wallpaperx/contracts/maker'
import { Sortable } from '@/components/ui/sortable'
import type { MakerChange } from '@/hooks/use-maker-editor'
import { addEffect, changeEffect, removeEffect, reorderEffects } from '@/lib/maker'
import { EffectPalette } from './effect-palette'
import { EffectSettings } from './effect-settings'
import { EffectTile } from './effect-tile'

type ImageLayer = Extract<MakerLayer, { kind: 'image' }>

interface EffectsPanelProps {
  layer: ImageLayer
  change: MakerChange
  /** Effects copy their files from Wallpaper Engine's assets; without them none can be added. */
  disabled?: boolean
}

/**
 * The effects of an image layer as tiles, first applied first: add one from the palette, drag
 * to reorder, and open one to tune it below.
 */
export function EffectsPanel({ layer, change, disabled }: EffectsPanelProps) {
  const [openId, setOpenId] = useState<number | null>(layer.effects[0]?.id ?? null)
  const open = layer.effects.find((effect) => effect.id === openId)
  const sectionRef = useRef<HTMLElement>(null)
  const focusFirstEffect = useRef(false)

  useEffect(() => {
    if (!focusFirstEffect.current || layer.effects.length === 0) return
    focusFirstEffect.current = false
    sectionRef.current?.querySelector<HTMLElement>('[data-slot="icon-tile"]')?.focus()
  }, [layer.effects.length])

  const toggle = (effectId: number) =>
    change((document) =>
      changeEffect(document, layer.id, effectId, (effect) => ({
        ...effect,
        visible: !effect.visible,
      })),
    )

  const remove = (effectId: number) => {
    const index = layer.effects.findIndex((effect) => effect.id === effectId)
    if (effectId === openId) {
      setOpenId((layer.effects[index + 1] ?? layer.effects[index - 1])?.id ?? null)
    }
    change((document) => removeEffect(document, layer.id, effectId))
  }

  const add = (effect: string) => {
    focusFirstEffect.current = layer.effects.length === 0
    change((document) => {
      // addEffect gives the new effect the document's next id
      setOpenId(nextMakerId(document))
      return addEffect(document, layer.id, effect)
    })
  }

  return (
    <section ref={sectionRef} className="space-y-2" aria-label="Effects">
      <h3 className="text-muted-foreground text-xs font-semibold tracking-wide uppercase">
        Effects
      </h3>

      {layer.effects.length === 0 ? (
        <EffectPalette wide disabled={disabled} onAdd={add} />
      ) : (
        <Sortable
          orientation="grid"
          value={layer.effects.map((effect) => String(effect.id))}
          onValueChange={(ids) => change((document) => reorderEffects(document, layer.id, ids))}
          className="grid grid-cols-5 gap-0.5"
        >
          {layer.effects.map((instance) => (
            <EffectTile
              key={instance.id}
              instance={instance}
              open={instance.id === open?.id}
              onSelect={() => setOpenId(instance.id === open?.id ? null : instance.id)}
              onToggle={() => toggle(instance.id)}
              onRemove={() => remove(instance.id)}
            />
          ))}
          <EffectPalette disabled={disabled} onAdd={add} />
        </Sortable>
      )}

      <AnimatePresence mode="wait" initial={false}>
        {open && (
          <motion.div
            key={open.id}
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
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
      </AnimatePresence>
    </section>
  )
}
