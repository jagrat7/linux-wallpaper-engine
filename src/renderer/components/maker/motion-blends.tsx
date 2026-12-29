import { Plus, Trash2 } from 'lucide-react'
import type { MakerBlend } from '@wallpaperx/contracts/maker-motion'
import { SelectControl } from '@/components/settings/controls/select-control'
import { Button } from '@/components/ui/button'
import { IconButton } from '@/components/ui/icon-button'
import { Input } from '@/components/ui/input'
import { addBlend } from '@/lib/maker-motion'
import { cn } from '@/lib/utils'
import type { MotionTabProps } from './motion-panel'
import { NumberField, PANEL_FIELD } from './number-field'

const TRIGGER = cn(PANEL_FIELD, 'h-7 w-full max-w-none text-xs')

export function Blends({ layer, motion, update }: MotionTabProps) {
  const clips = layer.rig?.clips ?? []
  const setBlend = (id: number, edit: Partial<MakerBlend>) =>
    update((current) => ({
      ...current,
      blends: current.blends.map((blend) => (blend.id === id ? { ...blend, ...edit } : blend)),
    }))
  const parameters = motion.parameters.map(({ id, name }) => ({ value: String(id), label: name }))
  const NONE = 'none'
  return (
    <div className="scrollbar-styled h-full space-y-4 overflow-y-auto text-xs">
      <p className="text-muted-foreground">
        A blend mixes animations by a value scripts can set, such as walking and running by speed
      </p>
      {motion.blends.map((blend) => (
        <section key={blend.id} aria-label={blend.name} className="space-y-1.5 border-b pb-3">
          <div className="flex max-w-xl items-center gap-2">
            <Input
              aria-label="Name of the blend"
              value={blend.name}
              onChange={(event) => setBlend(blend.id, { name: event.target.value })}
              className={cn(PANEL_FIELD, 'h-7 flex-1 text-xs')}
            />
            {[0, 1].map((axis) => (
              <div key={axis} className="flex flex-1 items-center gap-1">
                <span id={`blend-${blend.id}-${axis}`}>{axis === 0 ? 'By' : 'and'}</span>
                <SelectControl
                  labelledBy={`blend-${blend.id}-${axis}`}
                  options={
                    axis === 0
                      ? parameters
                      : [
                          { value: NONE, label: 'nothing' },
                          ...parameters.filter(
                            ({ value }) => value !== String(blend.parameters[0]),
                          ),
                        ]
                  }
                  value={String(blend.parameters[axis] ?? NONE)}
                  onChange={(value) => {
                    const next = [...blend.parameters]
                    if (value === NONE) next.length = 1
                    else next[axis] = Number(value)
                    setBlend(blend.id, { parameters: [...new Set(next)] })
                  }}
                  triggerClassName={TRIGGER}
                />
              </div>
            ))}
            <IconButton
              size="sm"
              icon={Trash2}
              aria-label={`Remove ${blend.name}`}
              onClick={() =>
                update((current) => ({
                  ...current,
                  blends: current.blends.filter(({ id }) => id !== blend.id),
                }))
              }
            />
          </div>
          {blend.samples.map((sample, index) => {
            const set = (edit: Partial<typeof sample>) =>
              setBlend(blend.id, {
                samples: blend.samples.map((s, at) => (at === index ? { ...s, ...edit } : s)),
              })
            return (
              <div key={index} className="flex max-w-xl items-center gap-2 pl-4">
                <span id={`sample-${blend.id}-${index}`} className="sr-only">
                  Animation {index + 1}
                </span>
                <SelectControl
                  labelledBy={`sample-${blend.id}-${index}`}
                  options={clips.map(({ id, name }) => ({ value: String(id), label: name }))}
                  value={String(sample.clip)}
                  onChange={(value) => set({ clip: Number(value) })}
                  triggerClassName={TRIGGER}
                />
                <NumberField
                  label={`Where animation ${index + 1} plays alone`}
                  prefix={blend.parameters.length > 1 ? 'x' : 'at'}
                  value={sample.x}
                  step={0.05}
                  className="w-24"
                  onChange={(x) => set({ x })}
                />
                {blend.parameters.length > 1 && (
                  <NumberField
                    label={`Where animation ${index + 1} plays alone, second value`}
                    prefix="y"
                    value={sample.y ?? 0}
                    step={0.05}
                    className="w-24"
                    onChange={(y) => set({ y })}
                  />
                )}
                <IconButton
                  size="sm"
                  icon={Trash2}
                  aria-label={`Take animation ${index + 1} out`}
                  onClick={() =>
                    setBlend(blend.id, { samples: blend.samples.filter((_, at) => at !== index) })
                  }
                />
              </div>
            )
          })}
          <Button
            size="xs"
            variant="ghost"
            onClick={() =>
              setBlend(blend.id, { samples: [...blend.samples, { clip: clips[0].id, x: 1 }] })
            }
          >
            <Plus />
            Add animation
          </Button>
        </section>
      ))}
      <Button size="xs" variant="outline" onClick={() => update((c) => addBlend(c, clips))}>
        <Plus />
        New blend
      </Button>
      {motion.parameters.length > 0 && (
        <section aria-label="Values" className="max-w-xl space-y-1.5">
          <h3 className="text-muted-foreground font-semibold">Values</h3>
          {motion.parameters.map((parameter) => {
            const set = (edit: Partial<typeof parameter>) =>
              update((current) => ({
                ...current,
                parameters: current.parameters.map((p) =>
                  p.id === parameter.id ? { ...p, ...edit } : p,
                ),
              }))
            return (
              <div key={parameter.id} className="flex items-center gap-2">
                <Input
                  aria-label="Name of the value"
                  value={parameter.name}
                  onChange={(event) => set({ name: event.target.value })}
                  className={cn(PANEL_FIELD, 'h-7 flex-1 text-xs')}
                />
                {(['min', 'max', 'initial'] as const).map((field) => (
                  <NumberField
                    key={field}
                    label={`${parameter.name}: ${field}`}
                    prefix={field === 'initial' ? 'start' : field}
                    value={parameter[field]}
                    step={0.1}
                    className="w-28"
                    onChange={(value) => set({ [field]: value })}
                  />
                ))}
              </div>
            )
          })}
          <Button
            size="xs"
            variant="ghost"
            onClick={() =>
              update((current) => ({
                ...current,
                lastId: current.lastId + 1,
                parameters: [
                  ...current.parameters,
                  { id: current.lastId + 1, name: 'direction', min: -1, max: 1, initial: 0 },
                ],
              }))
            }
          >
            <Plus />
            Add value
          </Button>
        </section>
      )}
    </div>
  )
}
