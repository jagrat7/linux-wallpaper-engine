import {
  MAKER_ANCHORS,
  MAKER_TEXT_PADDING,
  makerLayerEffects,
  type MakerDocument,
  type MakerLayer,
} from '@wallpaperx/contracts/maker'
import { SelectControl } from '@/components/settings/controls/select-control'
import { cn } from '@/lib/utils'
import { ColorRow } from './color-row'
import { InspectorRow } from './inspector-row'
import { PANEL_FIELD } from './number-field'
import { SwitchRow } from './switch-row'
import { ValueSlider } from './value-slider'

export type TextLayer = Extract<MakerLayer, { kind: 'text' }>

const ALIGNMENTS = [
  { label: 'Left', value: 'left' },
  { label: 'Center', value: 'center' },
  { label: 'Right', value: 'right' },
] as const
const VERTICAL_ALIGNMENTS = [
  { label: 'Top', value: 'top' },
  { label: 'Center', value: 'center' },
  { label: 'Bottom', value: 'bottom' },
] as const
const ANCHOR_OPTIONS = [{ label: 'None', value: 'none' }, ...MAKER_ANCHORS] as const

interface TextLayoutSettingsProps {
  layer: TextLayer
  document: MakerDocument
  set: (patch: Partial<TextLayer>) => void
}

/** How a caption's rows are laid out: alignment, spacing, screen anchor, limits and background. */
export function TextLayoutSettings({ layer, document, set }: TextLayoutSettingsProps) {
  const [letterSpacing, rowSpacing] = layer.spacing ?? [0, 0]
  const triggerClassName = cn(PANEL_FIELD, 'h-7 w-full max-w-none text-xs')

  return (
    <>
      <InspectorRow label="Align">
        {(labelId) => (
          <SelectControl
            options={ALIGNMENTS}
            value={layer.horizontalAlign ?? 'center'}
            labelledBy={labelId}
            onChange={(horizontalAlign) => set({ horizontalAlign })}
            triggerClassName={triggerClassName}
          />
        )}
      </InspectorRow>
      <InspectorRow label="Vertical align">
        {(labelId) => (
          <SelectControl
            options={VERTICAL_ALIGNMENTS}
            value={layer.verticalAlign ?? 'center'}
            labelledBy={labelId}
            onChange={(verticalAlign) => set({ verticalAlign })}
            triggerClassName={triggerClassName}
          />
        )}
      </InspectorRow>
      <InspectorRow label="Screen anchor">
        {(labelId) => (
          <SelectControl
            options={ANCHOR_OPTIONS}
            value={layer.anchor ?? 'none'}
            labelledBy={labelId}
            onChange={(anchor) => set({ anchor: anchor === 'none' ? undefined : anchor })}
            triggerClassName={triggerClassName}
          />
        )}
      </InspectorRow>
      {(
        [
          ['Letter spacing', letterSpacing, (value) => [value, rowSpacing]],
          ['Row spacing', rowSpacing, (value) => [letterSpacing, value]],
        ] as Array<[string, number, (value: number) => [number, number]]>
      ).map(([label, value, spacing]) => (
        <InspectorRow
          key={label}
          label={label}
          onReset={value === 0 ? undefined : () => set({ spacing: spacing(0) })}
        >
          {(labelId) => (
            <ValueSlider
              min={-50}
              max={100}
              step={1}
              value={value}
              labelledBy={labelId}
              onChange={(next) => set({ spacing: spacing(next) })}
            />
          )}
        </InspectorRow>
      ))}
      <SwitchRow
        label="Wrap text"
        checked={layer.maxWidth !== undefined}
        onChange={(wrap) => set({ maxWidth: wrap ? Math.round(document.width * 0.6) : undefined })}
      />
      {layer.maxWidth !== undefined && (
        <InspectorRow label="Row width">
          {(labelId) => (
            <ValueSlider
              min={1}
              max={document.width}
              step={1}
              floor={1}
              value={layer.maxWidth ?? 1}
              labelledBy={labelId}
              onChange={(maxWidth) => set({ maxWidth })}
            />
          )}
        </InspectorRow>
      )}
      {layer.maxWidth !== undefined && (
        <SwitchRow
          label="Justify"
          checked={layer.justify ?? false}
          onChange={(justify) => set({ justify })}
        />
      )}
      <SwitchRow
        label="Limit rows"
        checked={layer.maxRows !== undefined}
        onChange={(limit) => set({ maxRows: limit ? 1 : undefined })}
      />
      {layer.maxRows !== undefined && (
        <InspectorRow label="Rows">
          {(labelId) => (
            <ValueSlider
              min={1}
              max={20}
              step={1}
              floor={1}
              value={layer.maxRows ?? 1}
              labelledBy={labelId}
              onChange={(maxRows) => set({ maxRows: Math.round(maxRows) })}
            />
          )}
        </InspectorRow>
      )}
      {layer.maxRows !== undefined && (
        <SwitchRow
          label="Use ellipsis"
          checked={layer.useEllipsis ?? false}
          onChange={(useEllipsis) => set({ useEllipsis })}
        />
      )}
      <SwitchRow
        label="Background"
        checked={layer.background !== undefined}
        onChange={(show) => set({ background: show ? '0 0 0' : undefined })}
      />
      {layer.background !== undefined && (
        <ColorRow
          label="Background color"
          value={layer.background}
          onChange={(background) => set({ background })}
        />
      )}
      {/* Effects reach as far past the text as the background does */}
      {(layer.background !== undefined || makerLayerEffects(layer).length > 0) && (
        <InspectorRow label="Padding">
          {(labelId) => (
            <ValueSlider
              min={0}
              max={200}
              step={1}
              floor={0}
              ceiling={512}
              value={layer.padding ?? MAKER_TEXT_PADDING}
              labelledBy={labelId}
              onChange={(padding) => set({ padding })}
            />
          )}
        </InspectorRow>
      )}
    </>
  )
}
