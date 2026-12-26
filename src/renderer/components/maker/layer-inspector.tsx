import { useRef } from 'react'
import {
  MAKER_BLEND_MODES,
  MAKER_FONTS,
  isMakerGroup,
  type MakerDocument,
  type MakerLayer,
} from '@wallpaperx/contracts/maker'
import { ColorControl } from '@/components/settings/controls/color-control'
import { SelectControl } from '@/components/settings/controls/select-control'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import type { MakerChange } from '@/hooks/use-maker-editor'
import {
  MAKER_PARTICLE_OPTIONS,
  changeLayer,
  layerLabel,
  particleNote,
  setCaption,
  setLayerGroup,
  showLayerWhen,
  toggleCaptionInput,
  type LayerPart,
} from '@/lib/maker'
import { cn, hexToPropertyColor, propertyColorToHex } from '@/lib/utils'
import { EffectSettings } from './effect-settings'
import { ExposeToggle } from './expose-toggle'
import { InspectorRow } from './inspector-row'
import { PANEL_FIELD } from './number-field'
import { ValueSlider } from './value-slider'

const BLEND_OPTIONS = MAKER_BLEND_MODES.map((label, value) => ({ label, value: String(value) }))
const IMAGE_VALUES = [
  { field: 'rotation', label: 'Rotation', initial: 0, min: -180, max: 180, step: 1, suffix: '°' },
  {
    field: 'alpha',
    label: 'Opacity',
    initial: 1,
    min: 0,
    max: 1,
    step: 0.01,
    floor: 0,
    ceiling: 1,
  },
  { field: 'brightness', label: 'Brightness', initial: 1, min: 0, max: 2, step: 0.01, floor: 0 },
] as const
const PARTICLE_VALUES = [
  { field: 'count', label: 'Count' },
  { field: 'rate', label: 'Playback rate' },
  { field: 'size', label: 'Size' },
  { field: 'speed', label: 'Speed' },
  { field: 'lifetime', label: 'Lifetime' },
  { field: 'alpha', label: 'Opacity' },
] as const

// The Shown select's values: always, `<dropdown>=<choice>`, a new choice `<dropdown>=`, or a
// new dropdown `=`
const ALWAYS = 'always'

const shownValue = (layer: MakerLayer): string => {
  const binding = layer.bindings?.visible
  return typeof binding === 'object' ? `${binding.name}=${binding.condition}` : ALWAYS
}

/** Always, or while a choice of one of the wallpaper's dropdowns is picked, or a new one. */
const shownOptions = (document: MakerDocument) => [
  { label: 'Always', value: ALWAYS },
  ...document.properties.flatMap((property) =>
    property.type === 'combo'
      ? [
          ...(property.options ?? []).map((option) => ({
            label: `${property.text}: ${option.label}`,
            value: `${property.name}=${option.value}`,
          })),
          { label: `${property.text}: new choice`, value: `${property.name}=` },
        ]
      : [],
  ),
  { label: 'New dropdown in settings', value: '=' },
]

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
 * The settings of the row picked under a layer: its own settings or one of a picture's effects.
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
      {layer.kind === 'image' && (
        <>
          {IMAGE_VALUES.map(({ field, label, initial, ...range }) => {
            const value = layer[field] ?? initial
            const set = (next: number | undefined) =>
              update(field, (current) =>
                current.kind === 'image' ? { ...current, [field]: next } : current,
              )
            return (
              <InspectorRow
                key={field}
                label={label}
                onReset={value === initial ? undefined : () => set(undefined)}
              >
                {(labelId) => (
                  <ValueSlider {...range} value={value} labelledBy={labelId} onChange={set} />
                )}
              </InspectorRow>
            )
          })}
          <InspectorRow label="Tint">
            {(labelId) => (
              <ColorControl
                value={propertyColorToHex(layer.color ?? '1 1 1')}
                labelledBy={labelId}
                onChange={(hex) =>
                  update('color', (current) =>
                    current.kind === 'image'
                      ? { ...current, color: hexToPropertyColor(hex) }
                      : current,
                  )
                }
              />
            )}
          </InspectorRow>
          {layer.model && (
            <div className="border-border/60 mt-2 border-t pt-2">
              <div className="mb-1 flex items-center justify-between px-1 text-xs font-medium">
                <span>Animation clips</span>
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={() =>
                    update('animation', (current) =>
                      current.kind === 'image'
                        ? {
                            ...current,
                            animationLayers: [
                              ...(current.animationLayers ?? []),
                              { id: Date.now(), animation: 0, rate: 1, blend: 1, additive: false },
                            ],
                          }
                        : current,
                    )
                  }
                >
                  Add clip
                </Button>
              </div>
              {(layer.animationLayers ?? []).map((clip, index) => (
                <div key={clip.id} className="mb-1 grid grid-cols-[1fr_1fr_1fr_auto] gap-1">
                  <Input
                    type="number"
                    aria-label={`Clip ${index + 1} id`}
                    value={clip.animation}
                    onChange={(event) =>
                      update('animation', (current) =>
                        current.kind === 'image'
                          ? {
                              ...current,
                              animationLayers: (current.animationLayers ?? []).map((item) =>
                                item.id === clip.id
                                  ? {
                                      ...item,
                                      animation: Math.max(0, Number(event.target.value) || 0),
                                    }
                                  : item,
                              ),
                            }
                          : current,
                      )
                    }
                    className={cn(PANEL_FIELD, 'h-7 text-xs')}
                  />
                  <Input
                    type="number"
                    aria-label={`Clip ${index + 1} rate`}
                    step="0.1"
                    value={clip.rate}
                    onChange={(event) =>
                      update('animation', (current) =>
                        current.kind === 'image'
                          ? {
                              ...current,
                              animationLayers: (current.animationLayers ?? []).map((item) =>
                                item.id === clip.id
                                  ? { ...item, rate: Number(event.target.value) || 0 }
                                  : item,
                              ),
                            }
                          : current,
                      )
                    }
                    className={cn(PANEL_FIELD, 'h-7 text-xs')}
                  />
                  <Input
                    type="number"
                    aria-label={`Clip ${index + 1} blend`}
                    min="0"
                    max="1"
                    step="0.1"
                    value={clip.blend}
                    onChange={(event) =>
                      update('animation', (current) =>
                        current.kind === 'image'
                          ? {
                              ...current,
                              animationLayers: (current.animationLayers ?? []).map((item) =>
                                item.id === clip.id
                                  ? {
                                      ...item,
                                      blend: Math.min(
                                        1,
                                        Math.max(0, Number(event.target.value) || 0),
                                      ),
                                    }
                                  : item,
                              ),
                            }
                          : current,
                      )
                    }
                    className={cn(PANEL_FIELD, 'h-7 text-xs')}
                  />
                  <Button
                    size="xs"
                    variant="ghost"
                    aria-label={`Remove clip ${index + 1}`}
                    onClick={() =>
                      update('animation', (current) =>
                        current.kind === 'image'
                          ? {
                              ...current,
                              animationLayers: (current.animationLayers ?? []).filter(
                                (item) => item.id !== clip.id,
                              ),
                            }
                          : current,
                      )
                    }
                  >
                    ×
                  </Button>
                </div>
              ))}
              <p className="text-muted-foreground px-1 text-[10px]">Clip ID · rate · blend</p>
            </div>
          )}
          <InspectorRow label="Blend mode">
            {(labelId) => (
              <SelectControl
                options={BLEND_OPTIONS}
                value={String(layer.colorBlendMode ?? 0)}
                labelledBy={labelId}
                onChange={(mode) =>
                  update('colorBlendMode', (current) =>
                    current.kind === 'image'
                      ? { ...current, colorBlendMode: Number(mode) }
                      : current,
                  )
                }
                triggerClassName={cn(PANEL_FIELD, 'h-7 w-full max-w-none text-xs')}
              />
            )}
          </InspectorRow>
        </>
      )}

      {layer.kind === 'text' && (
        <>
          <InspectorRow
            label="Text"
            stacked
            trailing={
              <ExposeToggle
                label="Text"
                exposed={Boolean(layer.bindings?.text)}
                onToggle={() => change((current) => toggleCaptionInput(current, layer.id))}
              />
            }
          >
            {(labelId) => (
              <Input
                autoFocus={focusText}
                onFocus={(event) => {
                  if (!selectText.current) return
                  selectText.current = false
                  event.currentTarget.select()
                }}
                value={layer.text}
                onChange={(event) => {
                  const text = event.target.value
                  change((current) => setCaption(current, layer.id, text), {
                    group: `${layer.id}:text`,
                  })
                }}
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
        </>
      )}

      {(layer.kind === 'text' || layer.kind === 'solid') && (
        <InspectorRow label="Color">
          {(labelId) => (
            <ColorControl
              value={propertyColorToHex(layer.color)}
              labelledBy={labelId}
              onChange={(hex) =>
                update('color', (current) =>
                  current.kind === 'text' || current.kind === 'solid'
                    ? { ...current, color: hexToPropertyColor(hex) }
                    : current,
                )
              }
            />
          )}
        </InspectorRow>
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
          {PARTICLE_VALUES.map(({ field, label }) => {
            const value = layer.overrides?.[field] ?? 1
            // linux-wallpaperengine plays particles no faster than their own rate
            const ceiling = field === 'alpha' || field === 'rate' ? 1 : undefined
            const set = (next: number | undefined) =>
              update(field, (current) =>
                current.kind === 'particle'
                  ? { ...current, overrides: { ...current.overrides, [field]: next } }
                  : current,
              )
            return (
              <InspectorRow
                key={field}
                label={label}
                onReset={value === 1 ? undefined : () => set(undefined)}
              >
                {(labelId) => (
                  <ValueSlider
                    min={0}
                    max={ceiling ?? 3}
                    step={0.01}
                    floor={0}
                    ceiling={ceiling}
                    value={value}
                    labelledBy={labelId}
                    suffix={field === 'alpha' ? undefined : '×'}
                    onChange={set}
                  />
                )}
              </InspectorRow>
            )
          })}
          <InspectorRow label="Color">
            {(labelId) => (
              <ColorControl
                value={propertyColorToHex(layer.overrides?.color ?? '1 1 1')}
                labelledBy={labelId}
                onChange={(hex) =>
                  update('color', (current) =>
                    current.kind === 'particle'
                      ? {
                          ...current,
                          overrides: { ...current.overrides, color: hexToPropertyColor(hex) },
                        }
                      : current,
                  )
                }
              />
            )}
          </InspectorRow>
        </>
      )}
      {layer.kind === 'sound' && (
        <>
          <p className="text-muted-foreground px-1 pb-1 text-xs">The preview plays no sound</p>
          <InspectorRow label="Loop">
            {(labelId) => (
              <Switch
                checked={layer.loop}
                onCheckedChange={(loop) =>
                  update('loop', (current) =>
                    current.kind === 'sound' ? { ...current, loop } : current,
                  )
                }
                aria-labelledby={labelId}
                className="ml-auto"
              />
            )}
          </InspectorRow>
          <InspectorRow label="Volume">
            {(labelId) => (
              <ValueSlider
                min={0}
                max={1}
                step={0.01}
                floor={0}
                ceiling={1}
                value={layer.volume}
                labelledBy={labelId}
                onChange={(volume) =>
                  update('volume', (current) =>
                    current.kind === 'sound' ? { ...current, volume } : current,
                  )
                }
              />
            )}
          </InspectorRow>
        </>
      )}

      {isMakerGroup(layer) &&
        document.layers.toReversed().map(
          (member) =>
            (member.kind === 'image' || member.kind === 'solid') &&
            !isMakerGroup(member) && (
              <InspectorRow key={member.id} label={layerLabel(member)}>
                {(labelId) => (
                  <Switch
                    checked={member.parent === layer.id}
                    onCheckedChange={(inGroup) =>
                      change((current) =>
                        setLayerGroup(current, member.id, inGroup ? layer.id : undefined),
                      )
                    }
                    aria-labelledby={labelId}
                    className="ml-auto"
                  />
                )}
              </InspectorRow>
            ),
        )}

      {/* A dropdown cannot keep a sound quiet, so it has no Shown */}
      {layer.kind !== 'sound' && (
        <InspectorRow label="Shown">
          {(labelId) => (
            <SelectControl
              options={shownOptions(document)}
              value={shownValue(layer)}
              labelledBy={labelId}
              onChange={(value) => {
                const [name, condition] = value.split('=')
                change((current) =>
                  showLayerWhen(
                    current,
                    layer.id,
                    value === ALWAYS
                      ? undefined
                      : { name: name || undefined, condition: condition || undefined },
                  ),
                )
              }}
              triggerClassName={cn(PANEL_FIELD, 'h-7 w-full max-w-none text-xs')}
            />
          )}
        </InspectorRow>
      )}
    </div>
  )
}
