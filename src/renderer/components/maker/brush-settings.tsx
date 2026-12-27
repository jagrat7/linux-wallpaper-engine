import { use } from 'react'
import { Brush, Droplet, Eraser, Pipette } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { IconButton } from '@/components/ui/icon-button'
import { Switch } from '@/components/ui/switch'
import { TextureContext } from '@/hooks/use-mask-painting'
import { InspectorRow } from './inspector-row'
import { ValueSlider } from './value-slider'

const MODES = [
  { mode: 'paint', label: 'Paint', icon: Brush },
  { mode: 'erase', label: 'Erase', icon: Eraser },
  { mode: 'smooth', label: 'Smooth', icon: Droplet },
] as const

const showBrush = (element: HTMLElement | null) => element?.scrollIntoView({ block: 'nearest' })

const toPercent = (share: number) => Math.round(share * 100)

/** The brush a mask is painted with, under the mask's own row while it is being painted. */
export function BrushSettings() {
  const { brush, maxSize, setBrush, picking, togglePicking } = use(TextureContext)

  return (
    <div
      // The pane may be too short to show it under its row
      ref={showBrush}
      role="group"
      aria-label="Brush"
      className="bg-muted/40 my-1 rounded-md py-1"
    >
      <p className="text-muted-foreground px-1 pb-1 text-xs">
        Paint where the effect shows. <kbd>[</kbd> and <kbd>]</kbd> resize the brush, <kbd>Esc</kbd>{' '}
        stops
      </p>
      <div role="group" aria-label="Brush mode" className="flex gap-1 px-1 pb-1">
        {MODES.map(({ mode, label, icon: Icon }) => (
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
        ))}
      </div>
      {brush.mode !== 'erase' && (
        <InspectorRow
          label="Amount"
          trailing={
            <IconButton
              icon={Pipette}
              size="sm"
              pressed={picking}
              aria-label="Pick up the amount from the mask"
              title="Pick up the amount from the mask (I)"
              onClick={togglePicking}
            />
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
