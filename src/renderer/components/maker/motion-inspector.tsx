import { Trash2 } from 'lucide-react'
import type { MakerMachine, MakerMotion } from '@wallpaperx/contracts/maker-motion'
import { Button } from '@/components/ui/button'
import { type ModelLayer, type Selection, removePart } from '@/lib/maker-motion'
import { MotionChoice } from './motion-choice'
import { MotionText } from './motion-text'
import { StateSettings } from './state-settings'
import { SwitchRow } from './switch-row'
import { TransitionSettings } from './transition-settings'

export interface MotionInspectorProps {
  layer: ModelLayer
  motion: MakerMotion
  machine: MakerMachine
  selected: Selection | null
  onSelect: (selection: Selection | null) => void
  change: (update: (machine: MakerMachine) => MakerMachine) => void
  changeMotion: (update: (motion: MakerMotion) => MakerMotion) => void
}

/** The settings of the state, transition or target picked in a machine, or of the machine itself. */
export function MotionInspector(props: MotionInspectorProps) {
  const { machine, selected, change, onSelect } = props
  const state = selected?.kind === 'state' && machine.states.find(({ id }) => id === selected.id)
  const way =
    selected?.kind === 'transition' && machine.transitions.find(({ id }) => id === selected.id)
  const target = selected?.kind === 'target' && machine.targets.find(({ id }) => id === selected.id)
  const states = machine.states.map(({ id, name }) => ({ value: String(id), label: name }))
  return (
    <div className="space-y-1.5">
      {state ? (
        <StateSettings {...props} state={state} />
      ) : way ? (
        <TransitionSettings {...props} way={way} />
      ) : target ? (
        <>
          <MotionText
            label="Name"
            value={target.name}
            onChange={(name) =>
              change((current) => ({
                ...current,
                targets: current.targets.map((t) => (t.id === target.id ? { ...t, name } : t)),
              }))
            }
          />
          <MotionChoice
            label="Leads to"
            options={states}
            value={String(target.entry)}
            onChange={(entry) =>
              change((current) => ({
                ...current,
                targets: current.targets.map((t) =>
                  t.id === target.id ? { ...t, entry: Number(entry) } : t,
                ),
              }))
            }
          />
          <SwitchRow
            label="Start here"
            checked={machine.initial === target.id}
            onChange={(on) => on && change((current) => ({ ...current, initial: target.id }))}
          />
        </>
      ) : (
        <MotionText
          label="Name"
          value={machine.name}
          onChange={(name) => change((current) => ({ ...current, name }))}
        />
      )}
      {selected && (
        <Button
          size="xs"
          variant="ghost"
          className="text-destructive"
          onClick={() => {
            change((current) => removePart(current, selected))
            onSelect(null)
          }}
        >
          <Trash2 />
          Remove {selected.kind}
        </Button>
      )}
    </div>
  )
}
