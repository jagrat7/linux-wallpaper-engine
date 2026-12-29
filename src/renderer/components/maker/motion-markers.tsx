import { Plus, Trash2 } from 'lucide-react'
import { SelectControl } from '@/components/settings/controls/select-control'
import { Button } from '@/components/ui/button'
import { IconButton } from '@/components/ui/icon-button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import type { MotionTabProps } from './motion-panel'
import { NumberField, PANEL_FIELD } from './number-field'

const TRIGGER = cn(PANEL_FIELD, 'h-7 w-full max-w-none text-xs')

export function Markers({ layer, motion, update }: MotionTabProps) {
  const clips = layer.rig?.clips ?? []
  return (
    <div className="scrollbar-styled h-full space-y-1.5 overflow-y-auto text-xs">
      <p className="text-muted-foreground pb-1">
        The same moment of several animations, such as the left foot touching the ground, by the
        same name. States can change there without a missed step
      </p>
      {motion.markers.map((marker, index) => {
        const set = (edit: Partial<typeof marker>) =>
          update((current) => ({
            ...current,
            markers: current.markers.map((m, at) => (at === index ? { ...m, ...edit } : m)),
          }))
        const frames = clips.find(({ id }) => id === marker.clip)?.frames
        return (
          <div key={index} className="flex max-w-xl items-center gap-2">
            <span id={`marker-${index}`} className="sr-only">
              Animation of marker {index + 1}
            </span>
            <SelectControl
              labelledBy={`marker-${index}`}
              options={clips.map(({ id, name }) => ({ value: String(id), label: name }))}
              value={String(marker.clip)}
              onChange={(value) => set({ clip: Number(value) })}
              triggerClassName={TRIGGER}
            />
            <Input
              aria-label={`Name of marker ${index + 1}`}
              value={marker.name}
              onChange={(event) => event.target.value && set({ name: event.target.value })}
              className={cn(PANEL_FIELD, 'h-7 flex-1 text-xs')}
            />
            <NumberField
              label={`Frame of marker ${index + 1}`}
              prefix="frame"
              value={marker.frame}
              min={0}
              max={frames}
              step={1}
              className="w-32"
              onChange={(value) => set({ frame: Math.round(value) })}
            />
            <IconButton
              size="sm"
              icon={Trash2}
              aria-label={`Remove marker ${index + 1}`}
              onClick={() =>
                update((current) => ({
                  ...current,
                  markers: current.markers.filter((_, at) => at !== index),
                }))
              }
            />
          </div>
        )
      })}
      <Button
        size="xs"
        variant="outline"
        onClick={() =>
          update((current) => ({
            ...current,
            markers: [...current.markers, { clip: clips[0].id, name: 'left_foot', frame: 0 }],
          }))
        }
      >
        <Plus />
        Add marker
      </Button>
    </div>
  )
}
