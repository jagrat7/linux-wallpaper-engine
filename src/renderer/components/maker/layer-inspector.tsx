import { MAKER_FONTS, type MakerDocument, type MakerLayer } from '@wallpaperx/contracts/maker'
import { ColorControl } from '@/components/settings/controls/color-control'
import { SelectControl } from '@/components/settings/controls/select-control'
import { Input } from '@/components/ui/input'
import type { MakerChange } from '@/hooks/use-maker-editor'
import { MAKER_PARTICLE_OPTIONS, changeLayer, layerLabel, moveLayer } from '@/lib/maker'
import { cn, hexToPropertyColor, propertyColorToHex } from '@/lib/utils'
import { EffectsPanel } from './effects-panel'
import { InspectorRow } from './inspector-row'
import { InspectorSection } from './inspector-section'
import { LAYER_ICONS } from './layer-icons'
import { NumberField, PANEL_FIELD } from './number-field'
import { ValueSlider } from './value-slider'

interface LayerInspectorProps {
  document: MakerDocument
  layer: MakerLayer
  change: MakerChange
  /** Opens the effect palette, for an image layer's effects. */
  onBrowseEffects: () => void
  /** Why effects cannot be added, when they cannot. */
  effectsUnavailable?: string
  /** Focuses a new caption's text, so typing replaces it. */
  focusText?: boolean
}

const KIND_NAMES = { image: 'Picture', text: 'Text', particle: 'Particles' } as const

/**
 * The selected layer's settings: a picture's effects, a caption's text and look, a particle
 * layer's preset, and where the layer sits.
 */
export function LayerInspector({
  document,
  layer,
  change,
  onBrowseEffects,
  effectsUnavailable,
  focusText,
}: LayerInspectorProps) {
  const update = (edit: (layer: MakerLayer) => MakerLayer) =>
    change((current) => changeLayer(current, layer.id, edit))
  const Icon = LAYER_ICONS[layer.kind]
  const centred = layer.origin[0] === document.width / 2 && layer.origin[1] === document.height / 2

  const position = (
    <InspectorSection
      key={`position-${layer.id}`}
      title="Position"
      defaultOpen={layer.kind !== 'image'}
    >
      <InspectorRow
        label="X / Y"
        onReset={
          centred
            ? undefined
            : () =>
                change((current) =>
                  moveLayer(current, layer.id, [document.width / 2, document.height / 2]),
                )
        }
      >
        {(labelId) => (
          <div role="group" aria-labelledby={labelId} className="flex flex-1 gap-1">
            <NumberField
              label="X"
              prefix="x"
              value={Math.round(layer.origin[0])}
              step={1}
              className="flex-1"
              onChange={(x) =>
                change((current) => moveLayer(current, layer.id, [x, layer.origin[1]]))
              }
            />
            <NumberField
              label="Y"
              prefix="y"
              value={Math.round(layer.origin[1])}
              step={1}
              className="flex-1"
              onChange={(y) =>
                change((current) => moveLayer(current, layer.id, [layer.origin[0], y]))
              }
            />
          </div>
        )}
      </InspectorRow>
      {layer.kind === 'image' && (
        <InspectorRow
          label="Scale"
          onReset={
            layer.scale[0] === 1 && layer.scale[1] === 1
              ? undefined
              : () =>
                  update((current) =>
                    current.kind === 'image' ? { ...current, scale: [1, 1] } : current,
                  )
          }
        >
          {(labelId) => (
            <ValueSlider
              min={0.1}
              max={3}
              step={0.05}
              value={layer.scale[0]}
              labelledBy={labelId}
              onChange={(scale) =>
                update((current) =>
                  current.kind === 'image' ? { ...current, scale: [scale, scale] } : current,
                )
              }
            />
          )}
        </InspectorRow>
      )}
    </InspectorSection>
  )

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <span className="bg-muted text-muted-foreground flex size-7 shrink-0 items-center justify-center rounded-md">
          <Icon className="size-3.5" aria-hidden />
        </span>
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{layerLabel(layer)}</p>
          <p className="text-muted-foreground text-[11px] leading-tight">
            {KIND_NAMES[layer.kind]}
          </p>
        </div>
      </div>

      {layer.kind === 'image' && (
        <EffectsPanel
          key={layer.id}
          layer={layer}
          change={change}
          onBrowse={onBrowseEffects}
          unavailable={effectsUnavailable}
        />
      )}

      {layer.kind === 'text' && (
        <InspectorSection title="Text">
          <InspectorRow label="Caption" stacked>
            {(labelId) => (
              <Input
                autoFocus={focusText}
                onFocus={(event) => {
                  if (focusText) event.currentTarget.select()
                }}
                value={layer.text}
                onChange={(event) =>
                  update((current) =>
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
                  update((current) => (current.kind === 'text' ? { ...current, font } : current))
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
                value={layer.pointSize}
                labelledBy={labelId}
                onChange={(pointSize) =>
                  update((current) =>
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
                  update((current) =>
                    current.kind === 'text'
                      ? { ...current, color: hexToPropertyColor(hex) }
                      : current,
                  )
                }
              />
            )}
          </InspectorRow>
        </InspectorSection>
      )}

      {layer.kind === 'particle' && (
        <InspectorSection title="Particles">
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
                  update((current) => {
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
        </InspectorSection>
      )}

      {position}
    </div>
  )
}
