import type { MakerState } from '@wallpaperx/contracts/maker-motion'
import { loops, setLoop } from '@/lib/maker-motion'
import { InspectorRow } from './inspector-row'
import { MotionAmount } from './motion-amount'
import { MotionChoice } from './motion-choice'
import type { MotionInspectorProps } from './motion-inspector'
import { MotionText } from './motion-text'
import { NumberField } from './number-field'
import { SwitchRow } from './switch-row'

/** Comma-separated names, as a list without empty ones. */
const list = (text: string) => {
  const names = text
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean)
  return names.length > 0 ? names : undefined
}

export function StateSettings({
  layer,
  motion,
  machine,
  state,
  change,
  changeMotion,
}: MotionInspectorProps & { state: MakerState }) {
  const set = (edit: Partial<MakerState>) =>
    change((current) => ({
      ...current,
      states: current.states.map((s) => (s.id === state.id ? { ...s, ...edit } : s)),
    }))
  const sources = [
    ...(layer.rig?.clips ?? []).map(({ id, name }) => ({ value: `clip:${id}`, label: name })),
    ...motion.blends.map(({ id, name }) => ({ value: `blend:${id}`, label: `${name} (blend)` })),
  ]
  const [fewest, most] = state.repeats
  return (
    <>
      <MotionText label="Name" value={state.name} onChange={(name) => set({ name })} />
      <MotionChoice
        label="Plays"
        options={sources}
        value={`${state.source.kind}:${state.source.id}`}
        onChange={(value) => {
          const [kind, id] = value.split(':')
          set({ source: { kind: kind === 'blend' ? 'blend' : 'clip', id: Number(id) } })
        }}
      />
      <MotionAmount
        label="Speed"
        value={state.rate}
        min={0.01}
        step={0.05}
        suffix="×"
        onChange={(rate) => set({ rate })}
      />
      <InspectorRow label="Plays again">
        {(labelId) => (
          <div role="group" aria-labelledby={labelId} className="flex flex-1 items-center gap-1">
            <NumberField
              label="At least"
              value={fewest}
              min={0}
              step={1}
              className="min-w-0 flex-1"
              onChange={(value) => {
                const times = Math.round(value)
                set({ repeats: [times, Math.max(times, most)] })
              }}
            />
            <span className="text-muted-foreground">to</span>
            <NumberField
              label="At most"
              value={most}
              min={0}
              step={1}
              suffix="×"
              className="min-w-0 flex-1"
              onChange={(value) => {
                const times = Math.round(value)
                set({ repeats: [Math.min(times, fewest), times] })
              }}
            />
          </div>
        )}
      </InspectorRow>
      <SwitchRow
        label="Loop"
        checked={loops(machine, state.id)}
        onChange={(on) => changeMotion((current) => setLoop(current, machine.id, state.id, on))}
      />
      <SwitchRow
        label="Go on where it was left"
        checked={state.resume ?? false}
        onChange={(on) => set({ resume: on || undefined })}
      />
      <MotionText
        label="Events on enter"
        value={state.onEnter?.join(', ') ?? ''}
        placeholder="Names, for scripts"
        onChange={(text) => set({ onEnter: list(text) })}
      />
      <MotionText
        label="Events on leave"
        value={state.onExit?.join(', ') ?? ''}
        placeholder="Names, for scripts"
        onChange={(text) => set({ onExit: list(text) })}
      />
    </>
  )
}
