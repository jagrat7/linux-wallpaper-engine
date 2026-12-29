import { MAKER_FONT_EFFECT_REACH } from '@wallpaperx/contracts/maker'
import { PIXELS_PER_POINT } from '@/lib/maker'
import { ColorRow } from './color-row'
import { InspectorRow } from './inspector-row'
import { SwitchRow } from './switch-row'
import type { TextLayer } from './text-layout-settings'
import { ValueSlider } from './value-slider'

// What Wallpaper Engine starts them at
const OUTLINE = { color: '0 0 0', thickness: 4 }
const BLUR = 6
const SHADOW: NonNullable<TextLayer['shadow']> = {
  color: '0 0 0',
  opacity: 1,
  size: 6,
  offset: [4, 4],
}

interface FontEffectSettingsProps {
  layer: TextLayer
  set: (patch: Partial<TextLayer>) => void
}

/** What a caption's letters are drawn with besides their color: an outline, a blur, a shadow. */
export function FontEffectSettings({ layer, set }: FontEffectSettingsProps) {
  const { outline, blur, shadow } = layer
  const fontSize = layer.pointSize * PIXELS_PER_POINT
  const largest = Math.max(1, Math.floor(fontSize * MAKER_FONT_EFFECT_REACH.other))

  const slider = (
    label: string,
    value: number,
    onChange: (value: number) => void,
    range: { min: number; max: number; step?: number } = { min: 0, max: largest },
  ) => (
    <InspectorRow label={label}>
      {(labelId) => (
        <ValueSlider
          step={1}
          {...range}
          floor={range.min}
          ceiling={range.max}
          value={value}
          labelledBy={labelId}
          onChange={onChange}
        />
      )}
    </InspectorRow>
  )
  return (
    <>
      <SwitchRow
        label="Outline"
        checked={outline !== undefined}
        onChange={(show) => set({ outline: show ? OUTLINE : undefined })}
      />
      {outline && (
        <>
          <ColorRow
            label="Outline color"
            value={outline.color}
            onChange={(color) => set({ outline: { ...outline, color } })}
          />
          {slider(
            'Thickness',
            outline.thickness,
            (thickness) => set({ outline: { ...outline, thickness } }),
            {
              min: 1,
              max: Math.max(2, Math.floor(fontSize * MAKER_FONT_EFFECT_REACH.outline)),
            },
          )}
        </>
      )}
      <SwitchRow
        label="Blur"
        checked={blur !== undefined}
        onChange={(show) => set({ blur: show ? BLUR : undefined })}
      />
      {blur !== undefined && slider('Blur size', blur, (next) => set({ blur: next }))}
      <SwitchRow
        label="Shadow"
        checked={shadow !== undefined}
        onChange={(show) => set({ shadow: show ? SHADOW : undefined })}
      />
      {shadow && (
        <>
          <ColorRow
            label="Shadow color"
            value={shadow.color}
            onChange={(color) => set({ shadow: { ...shadow, color } })}
          />
          {slider('Softness', shadow.size, (size) => set({ shadow: { ...shadow, size } }))}
          {slider(
            'Shadow opacity',
            shadow.opacity,
            (opacity) => set({ shadow: { ...shadow, opacity } }),
            { min: 0, max: 1, step: 0.01 },
          )}
          {slider(
            'Shadow X',
            shadow.offset[0],
            (x) => set({ shadow: { ...shadow, offset: [x, shadow.offset[1]] } }),
            { min: -largest, max: largest },
          )}
          {slider(
            'Shadow Y',
            shadow.offset[1],
            (y) => set({ shadow: { ...shadow, offset: [shadow.offset[0], y] } }),
            { min: -largest, max: largest },
          )}
        </>
      )}
    </>
  )
}
