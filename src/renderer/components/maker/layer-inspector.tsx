import { useRef } from 'react'
import { MAKER_FONTS, type MakerDocument, type MakerLayer } from '@wallpaperx/contracts/maker'
import { ColorControl } from '@/components/settings/controls/color-control'
import { SelectControl } from '@/components/settings/controls/select-control'
import { Input } from '@/components/ui/input'
import type { MakerChange } from '@/hooks/use-maker-editor'
import { MAKER_PARTICLE_OPTIONS, changeLayer, particleNote, type LayerPart } from '@/lib/maker'
import { cn, hexToPropertyColor, propertyColorToHex } from '@/lib/utils'
import { EffectSettings } from './effect-settings'
import { InspectorRow } from './inspector-row'
import { PANEL_FIELD } from './number-field'
import { ValueSlider } from './value-slider'

interface LayerInspectorProps {
  document: MakerDocument
  layer: MakerLayer
  /** The row picked under the layer, whose settings show. */
  part: LayerPart
  change: MakerChange
  /** Focuses a new caption's text, so typing replaces it. */
  focusText?: boolean
}

/**
 * The settings of the row picked under a layer: one of a picture's effects, a caption's text
 * and look, or a particle layer's preset.
 */
export function LayerInspector({ document, layer, part, change, focusText }: LayerInspectorProps) {
  // `field` groups quick edits to one field, such as a slider drag, into one undo step
  const update = (field: string, edit: (layer: MakerLayer) => MakerLayer) =>
    change((current) => changeLayer(current, layer.id, edit), { group: `${layer.id}:${field}` })
  // A new caption's text is selected the first time it takes focus, so typing replaces it
  const selectText = useRef(focusText)

  if (typeof part === 'number') {
    const instance =
      layer.kind === 'image' ? layer.effects.find(({ id }) => id === part) : undefined
    return instance ? (
      <EffectSettings layerId={layer.id} instance={instance} change={change} />
    ) : null
  }

  return (
    <div>
      {layer.kind === 'text' && (
        <>
          <InspectorRow label="Text" stacked>
            {(labelId) => (
              <Input
                autoFocus={focusText}
                onFocus={(event) => {
                  if (!selectText.current) return
                  selectText.current = false
                  event.currentTarget.select()
                }}
                value={layer.text}
                onChange={(event) =>
                  update('text', (current) =>
                    current.kind === 'text' ? { ...current, text: event.target.value } : current,
                  )
                }
                placeholder="Type a caption"
                aria-labelledby={labelId}
                className={cn(PANEL_FIELD, 'h-8')}
              />
            )}
          </InspectorRow>
          <InspectorRow label="Font">
            {(labelId) => (
              <SelectControl
                options={MAKER_FONTS}
                value={layer.font}
                labelledBy={labelId}
                onChange={(font) =>
                  update('font', (current) =>
                    current.kind === 'text' ? { ...current, font } : current,
                  )
                }
                triggerClassName={cn(PANEL_FIELD, 'h-7 w-full max-w-none text-xs')}
              />
            )}
          </InspectorRow>
          <InspectorRow label="Size">
            {(labelId) => (
              <ValueSlider
                min={8}
                max={Math.max(64, Math.round(document.height / 3))}
                step={1}
                floor={1}
                value={layer.pointSize}
                labelledBy={labelId}
                onChange={(pointSize) =>
                  update('size', (current) =>
                    current.kind === 'text' ? { ...current, pointSize } : current,
                  )
                }
              />
            )}
          </InspectorRow>
          <InspectorRow label="Color">
            {(labelId) => (
              <ColorControl
                value={propertyColorToHex(layer.color)}
                labelledBy={labelId}
                onChange={(hex) =>
                  update('color', (current) =>
                    current.kind === 'text'
                      ? { ...current, color: hexToPropertyColor(hex) }
                      : current,
                  )
                }
              />
            )}
          </InspectorRow>
        </>
      )}

      {layer.kind === 'particle' && (
        <>
          <InspectorRow label="Preset">
            {(labelId) => (
              <SelectControl
                options={MAKER_PARTICLE_OPTIONS.map((preset) => ({
                  label: preset.label,
                  value: preset.id,
                }))}
                value={layer.preset}
                labelledBy={labelId}
                onChange={(id) =>
                  update('preset', (current) => {
                    const preset = MAKER_PARTICLE_OPTIONS.find((option) => option.id === id)
                    return current.kind === 'particle' && preset
                      ? { ...current, preset: preset.id, name: preset.name }
                      : current
                  })
                }
                triggerClassName={cn(PANEL_FIELD, 'h-7 w-full max-w-none text-xs')}
              />
            )}
          </InspectorRow>
          {particleNote(layer.preset) && (
            <p className="text-muted-foreground px-1 text-xs">{particleNote(layer.preset)}</p>
          )}
        </>
      )}
    </div>
  )
}
