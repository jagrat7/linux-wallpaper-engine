import { use } from 'react'
import {
  Brush,
  Droplet,
  Eraser,
  Maximize2,
  Minimize2,
  MoveRight,
  Pipette,
  RotateCcw,
  type LucideIcon,
} from 'lucide-react'
import type { MakerPaint } from '@wallpaperx/contracts/maker'
import { ColorControl } from '@/components/settings/controls/color-control'
import { Button } from '@/components/ui/button'
import { IconButton } from '@/components/ui/icon-button'
import { Switch } from '@/components/ui/switch'
import { TextureContext } from '@/hooks/use-mask-painting'
import { BRUSH_MODES, type BrushMode } from '@/lib/mask-brush'
import { InspectorRow } from './inspector-row'
import { ValueSlider } from './value-slider'

const MODES: Record<BrushMode, { label: string; icon: LucideIcon }> = {
  paint: { label: 'Paint', icon: Brush },
  erase: { label: 'Erase', icon: Eraser },
  smooth: { label: 'Smooth', icon: Droplet },
  fixed: { label: 'Fixed', icon: MoveRight },
  spin: { label: 'Spin', icon: RotateCcw },
  spread: { label: 'Spread', icon: Maximize2 },
  pinch: { label: 'Pinch', icon: Minimize2 },
}

const HINTS: Record<MakerPaint, string> = {
  mask: 'Paint where the effect shows.',
  depth: 'Paint near parts light and far parts dark.',
  flow: 'Drag the way the picture should move.',
  color: 'Paint the colors the effect uses.',
}

const showBrush = (element: HTMLElement | null) => element?.scrollIntoView({ block: 'nearest' })

const toPercent = (share: number) => Math.round(share * 100)

/** The brush a texture is painted with, under the texture's own row while it is being painted. */
export function BrushSettings({ paint }: { paint: MakerPaint }) {
  const { brush, maxSize, setBrush, picking, togglePicking } = use(TextureContext)
  const modes = BRUSH_MODES[paint]

  return (
    <div
      // The pane may be too short to show it under its row
      ref={showBrush}
      role="group"
      aria-label="Brush"
      className="bg-muted/40 my-1 rounded-md py-1"
    >
      <p className="text-muted-foreground px-1 pb-1 text-xs">
        {HINTS[paint]} <kbd>[</kbd> and <kbd>]</kbd> resize the brush, <kbd>Esc</kbd> stops
      </p>
      {modes.length > 1 && (
        <div role="group" aria-label="Brush mode" className="flex flex-wrap gap-1 px-1 pb-1">
          {modes.map((mode) => {
            const { label, icon: Icon } = MODES[mode]
            return (
              <Button
                key={mode}
                type="button"
                size="xs"
                variant={brush.mode === mode ? 'default' : 'outline'}
                aria-pressed={brush.mode === mode}
                className="flex-1"
                onClick={() => setBrush({ mode })}
              >
                <Icon />
                {label}
              </Button>
            )
          })}
        </div>
      )}
      {brush.mode === 'fixed' && (
        <InspectorRow label="Angle">
          {(labelId) => (
            <ValueSlider
              min={0}
              max={360}
              step={1}
              suffix="°"
              value={brush.angle}
              labelledBy={labelId}
              onChange={(angle) => setBrush({ angle })}
            />
          )}
        </InspectorRow>
      )}
      {paint === 'color' ? (
        <InspectorRow label="Color">
          {(labelId) => (
            <div className="ml-auto">
              <ColorControl
                value={brush.color}
                onChange={(color) => setBrush({ color })}
                labelledBy={labelId}
              />
            </div>
          )}
        </InspectorRow>
      ) : (
        brush.mode !== 'erase' && (
          <InspectorRow
            label={paint === 'flow' ? 'Strength' : 'Amount'}
            trailing={
              paint !== 'flow' && (
                <IconButton
                  icon={Pipette}
                  size="sm"
                  pressed={picking}
                  aria-label="Pick up the amount from the mask"
                  title="Pick up the amount from the mask (I)"
                  onClick={togglePicking}
                />
              )
            }
          >
            {(labelId) => (
              <ValueSlider
                min={0}
                max={255}
                step={1}
                floor={0}
                ceiling={255}
                value={brush.amount}
                labelledBy={labelId}
                onChange={(amount) => setBrush({ amount })}
              />
            )}
          </InspectorRow>
        )
      )}
      <InspectorRow label="Size">
        {(labelId) => (
          <ValueSlider
            min={1}
            max={maxSize}
            step={1}
            value={brush.size}
            labelledBy={labelId}
            onChange={(size) => setBrush({ size })}
          />
        )}
      </InspectorRow>
      {(['opacity', 'hardness'] as const).map((key) => (
        <InspectorRow key={key} label={key === 'opacity' ? 'Opacity' : 'Hardness'}>
          {(labelId) => (
            <ValueSlider
              min={key === 'opacity' ? 1 : 0}
              max={100}
              step={1}
              floor={key === 'opacity' ? 1 : 0}
              ceiling={100}
              suffix="%"
              value={toPercent(brush[key])}
              labelledBy={labelId}
              onChange={(percent) => setBrush({ [key]: percent / 100 })}
            />
          )}
        </InspectorRow>
      ))}
      <InspectorRow label="Show mask">
        {(labelId) => (
          <Switch
            checked={brush.showMask}
            onCheckedChange={(showMask) => setBrush({ showMask })}
            aria-labelledby={labelId}
            className="ml-auto"
          />
        )}
      </InspectorRow>
    </div>
  )
}
