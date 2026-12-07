import { Eye, EyeOff, Move, Trash2 } from 'lucide-react'
import type { MakerDocument, MakerLayer } from '@wallpaperx/contracts/maker'
import { IconButton } from '@/components/ui/icon-button'
import type { MakerChange } from '@/hooks/use-maker-editor'
import { layerLabel, partTitle, toggleEffect, type LayerPart } from '@/lib/maker'
import { EffectIcon } from './effect-icons'
import { EffectPalette } from './effect-palette'
import { LayerInspector } from './layer-inspector'
import { LAYER_ICONS } from './layer-icons'

const ROW_ICON = 'text-muted-foreground size-3.5 shrink-0'

interface EffectsPaneProps {
  document: MakerDocument
  /** The picked layer. */
  layer: MakerLayer | null
  /** The row picked under it, whose settings show. */
  part: LayerPart | null
  change: MakerChange
  /** Shows every effect to add to the picked picture, in place of the settings. */
  browsing: boolean
  /** Adds an effect by its catalog id to the picked picture. */
  onAddEffect: (effect: string) => void
  onClosePalette: () => void
  onRemoveEffect: (effectId: number) => void
  /** Focuses a new caption's text, so typing replaces it. */
  focusText: boolean
}

/**
 * The Effects pane of the editor's side panel: the settings of the row picked in the layer
 * list, under a line naming it, or every effect to add to the picked picture.
 */
export function EffectsPane({
  document,
  layer,
  part,
  change,
  browsing,
  onAddEffect,
  onClosePalette,
  onRemoveEffect,
  focusText,
}: EffectsPaneProps) {
  if (browsing) return <EffectPalette onAdd={onAddEffect} onClose={onClosePalette} />
  if (!layer || part === null) {
    return (
      <p className="text-muted-foreground px-4 py-6 text-center text-xs">
        Pick a layer to change it
      </p>
    )
  }

  const effect =
    layer.kind === 'image' && typeof part === 'number'
      ? layer.effects.find(({ id }) => id === part)
      : undefined
  const LayerIcon = LAYER_ICONS[layer.kind]
  const icon = effect ? (
    <span className="bg-muted/60 size-5 shrink-0 rounded p-px" data-play="hover">
      <EffectIcon effect={effect.effect} className="size-full" />
    </span>
  ) : part === 'position' ? (
    <Move className={ROW_ICON} aria-hidden />
  ) : (
    <LayerIcon className={ROW_ICON} aria-hidden />
  )

  return (
    <div className="scrollbar-styled min-h-0 flex-1 overflow-y-auto px-3 pb-3">
      <div className="flex h-8 items-center gap-2 border-b pr-0.5 pl-1">
        {icon}
        <span className="truncate text-sm font-medium">{partTitle(layer, part)}</span>
        <span className="text-muted-foreground min-w-0 flex-1 truncate text-xs">
          {layerLabel(layer)}
        </span>
        {effect && (
          <>
            <IconButton
              icon={effect.visible ? Eye : EyeOff}
              size="sm"
              aria-label={effect.visible ? 'Hide effect' : 'Show effect'}
              title={effect.visible ? 'Hide' : 'Show'}
              onClick={() => change((current) => toggleEffect(current, layer.id, effect.id))}
            />
            <IconButton
              icon={Trash2}
              size="sm"
              className="hover:text-destructive"
              aria-label="Remove effect"
              title="Remove"
              onClick={() => onRemoveEffect(effect.id)}
            />
          </>
        )}
      </div>
      <LayerInspector
        key={`${layer.id}:${part}`}
        document={document}
        layer={layer}
        part={part}
        change={change}
        focusText={focusText}
      />
    </div>
  )
}
