import type { MakerTransition } from '@wallpaperx/contracts/maker-motion'
import { MotionAmount } from './motion-amount'
import { MotionChoice } from './motion-choice'
import type { MotionInspectorProps } from './motion-inspector'
import { SwitchRow } from './switch-row'

const EXITS: { value: MakerTransition['exit']; label: string }[] = [
  { value: 'now', label: 'At once' },
  { value: 'cycle', label: 'When the animation ends' },
  { value: 'repeats', label: 'After its repeats' },
  { value: 'common', label: 'At a marker both have' },
  { value: 'marker', label: 'At a marker…' },
  { value: 'time', label: 'At a time…' },
]
const STARTS: { value: MakerTransition['start']; label: string }[] = [
  { value: 'beginning', label: 'At its beginning' },
  { value: 'time', label: 'At a time…' },
  { value: 'share', label: 'Partway…' },
  { value: 'cycle', label: 'At the same point' },
  { value: 'markers', label: 'At the same marker' },
]
const EASINGS: { value: MakerTransition['easing']; label: string }[] = [
  { value: 'linear', label: 'Even' },
  { value: 'in', label: 'Slow start' },
  { value: 'out', label: 'Slow end' },
  { value: 'inout', label: 'Slow start and end' },
]
export function TransitionSettings({
  motion,
  machine,
  way,
  change,
}: MotionInspectorProps & { way: MakerTransition }) {
  const set = (edit: Partial<MakerTransition>) =>
    change((current) => ({
      ...current,
      transitions: current.transitions.map((t) => (t.id === way.id ? { ...t, ...edit } : t)),
    }))
  const END = 'end'
  const markers = [...new Set(motion.markers.map(({ name }) => name))]
  const rivals = machine.transitions.filter(
    (other) => other.target === way.target && other.from.some((id) => way.from.includes(id)),
  )
  return (
    <>
      <MotionChoice
        label="Taken"
        options={[
          { value: END, label: 'When the state ends' },
          ...machine.targets.map(({ id, name }) => ({
            value: String(id),
            label: `Asked for “${name}”`,
          })),
        ]}
        value={way.target === undefined ? END : String(way.target)}
        onChange={(value) => set({ target: value === END ? undefined : Number(value) })}
      />
      {way.target !== undefined && (
        <MotionChoice
          label="Leaves"
          options={EXITS}
          value={way.exit}
          onChange={(exit) => set({ exit, exitMarker: way.exitMarker ?? markers[0] })}
        />
      )}
      {way.target !== undefined && way.exit === 'marker' && (
        <MotionChoice
          label="Marker"
          options={markers.map((name) => ({ value: name, label: name }))}
          value={way.exitMarker ?? ''}
          onChange={(exitMarker) => set({ exitMarker })}
        />
      )}
      {way.target !== undefined && way.exit === 'time' && (
        <MotionAmount
          label="Leaves at"
          value={way.exitTime ?? 0}
          min={0}
          step={0.1}
          suffix="s"
          onChange={(exitTime) => set({ exitTime })}
        />
      )}
      <MotionChoice
        label="Next starts"
        options={STARTS}
        value={way.start}
        onChange={(start) => set({ start })}
      />
      {(way.start === 'time' || way.start === 'share') && (
        <MotionAmount
          label="Starts at"
          value={way.startAt ?? 0}
          min={0}
          max={way.start === 'share' ? 1 : undefined}
          step={way.start === 'share' ? 0.05 : 0.1}
          suffix={way.start === 'share' ? undefined : 's'}
          onChange={(startAt) => set({ startAt })}
        />
      )}
      <MotionAmount
        label="Mixes over"
        value={way.blend}
        min={0}
        step={0.05}
        suffix="s"
        onChange={(blend) => set({ blend })}
      />
      <MotionChoice
        label="Easing"
        options={EASINGS}
        value={way.easing}
        onChange={(easing) => set({ easing })}
      />
      {rivals.length > 1 && (
        <MotionAmount
          label="How likely"
          value={way.weight}
          min={0.01}
          step={0.1}
          onChange={(weight) => set({ weight })}
        />
      )}
      {way.target !== undefined && (
        <SwitchRow
          label="Ends the request"
          checked={way.consume ?? false}
          onChange={(on) => set({ consume: on || undefined })}
        />
      )}
    </>
  )
}
