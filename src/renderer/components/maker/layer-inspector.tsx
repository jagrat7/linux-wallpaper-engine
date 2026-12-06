import type { ReactNode } from 'react'
import { MAKER_FONTS, type MakerDocument, type MakerLayer } from '@wallpaperx/contracts/maker'
import { ColorControl } from '@/components/settings/controls/color-control'
import { SelectControl } from '@/components/settings/controls/select-control'
import { SettingRow } from '@/components/settings/controls/setting-row-overlay'
import { SliderControl } from '@/components/settings/controls/slider-control'
import { Input } from '@/components/ui/input'
import { MAKER_PARTICLE_OPTIONS, changeLayer } from '@/lib/maker'
import type { MakerChange } from '@/hooks/use-maker-editor'
import { hexToPropertyColor, propertyColorToHex } from '@/lib/utils'

interface LayerInspectorProps {
  document: MakerDocument
  layer: MakerLayer
  change: MakerChange
}

// A labelled control; `reset` puts a changed value back
const row = (label: string, control: ReactNode, reset?: () => void) => (
  <SettingRow
    key={label}
    label={label}
    changed={reset !== undefined}
    onClear={reset}
    clearLabel="Reset to default"
    className="gap-3 bg-transparent px-2 py-1.5 ring-0"
  >
    {control}
  </SettingRow>
)

/** The selected layer's own settings: where it sits, and its picture, caption or particles. */
export function LayerInspector({ document, layer, change }: LayerInspectorProps) {
  const update = (edit: (layer: MakerLayer) => MakerLayer) =>
    change((current) => changeLayer(current, layer.id, edit))
  const centre = [document.width / 2, document.height / 2]

  const axis = (index: 0 | 1, label: string, max: number) =>
    row(
      label,
      <SliderControl
        min={0}
        max={max}
        step={1}
        value={Math.round(layer.origin[index])}
        onChange={(value) =>
          update((current) => {
            const origin: [number, number] = [current.origin[0], current.origin[1]]
            origin[index] = value
            return { ...current, origin }
          })
        }
        className="w-28"
      />,
      layer.origin[index] === centre[index]
        ? undefined
        : () =>
            update((current) => {
              const origin: [number, number] = [current.origin[0], current.origin[1]]
              origin[index] = centre[index]
              return { ...current, origin }
            }),
    )

  return (
    <section className="space-y-0.5" aria-label="Layer">
      {layer.kind === 'text' && (
        <>
          <div className="px-2 pb-1.5">
            <Input
              value={layer.text}
              onChange={(event) =>
                update((current) =>
                  current.kind === 'text' ? { ...current, text: event.target.value } : current,
                )
              }
              placeholder="Text"
              aria-label="Text"
            />
          </div>
          {row(
            'Font',
            <SelectControl
              options={MAKER_FONTS}
              value={layer.font}
              onChange={(font) =>
                update((current) => (current.kind === 'text' ? { ...current, font } : current))
              }
              triggerClassName="h-7 w-36 text-xs"
            />,
          )}
          {row(
            'Size',
            <SliderControl
              min={8}
              max={Math.max(64, Math.round(document.height / 3))}
              step={1}
              value={layer.pointSize}
              onChange={(pointSize) =>
                update((current) => (current.kind === 'text' ? { ...current, pointSize } : current))
              }
              className="w-28"
            />,
          )}
          {row(
            'Color',
            <ColorControl
              value={propertyColorToHex(layer.color)}
              onChange={(hex) =>
                update((current) =>
                  current.kind === 'text'
                    ? { ...current, color: hexToPropertyColor(hex) }
                    : current,
                )
              }
            />,
          )}
        </>
      )}

      {layer.kind === 'particle' &&
        row(
          'Preset',
          <SelectControl
            options={MAKER_PARTICLE_OPTIONS.map((preset) => ({
              label: preset.label,
              value: preset.id,
            }))}
            value={layer.preset}
            onChange={(id) =>
              update((current) => {
                const preset = MAKER_PARTICLE_OPTIONS.find((option) => option.id === id)
                return current.kind === 'particle' && preset
                  ? { ...current, preset: preset.id, name: preset.name }
                  : current
              })
            }
            triggerClassName="h-7 w-44 text-xs"
          />,
        )}

      {axis(0, 'X', document.width)}
      {axis(1, 'Y', document.height)}

      {layer.kind === 'image' &&
        row(
          'Scale',
          <SliderControl
            min={0.1}
            max={3}
            step={0.05}
            value={layer.scale[0]}
            onChange={(scale) =>
              update((current) =>
                current.kind === 'image' ? { ...current, scale: [scale, scale] } : current,
              )
            }
            className="w-28"
          />,
          layer.scale[0] === 1 && layer.scale[1] === 1
            ? undefined
            : () =>
                update((current) =>
                  current.kind === 'image' ? { ...current, scale: [1, 1] } : current,
                ),
        )}
    </section>
  )
}
