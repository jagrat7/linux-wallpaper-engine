import { AlignHorizontalDistributeCenter, Flag, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { SelectControl } from '@/components/settings/controls/select-control'
import { Button } from '@/components/ui/button'
import { IconButton } from '@/components/ui/icon-button'
import {
  type Selection,
  addMachine,
  addState,
  arrange,
  changeMachine,
  connect,
  machineIssues,
} from '@/lib/maker-motion'
import { cn } from '@/lib/utils'
import { InspectorRow } from './inspector-row'
import { MotionGraph } from './motion-graph'
import { MotionInspector } from './motion-inspector'
import type { MotionTabProps } from './motion-panel'
import { PANEL_FIELD } from './number-field'

const TRIGGER = cn(PANEL_FIELD, 'h-7 w-full max-w-none text-xs')

export function Machines({ layer, motion, update }: MotionTabProps) {
  const [picked, setPicked] = useState<number>()
  const [selected, setSelected] = useState<Selection | null>(null)
  const machine = motion.machines.find(({ id }) => id === picked) ?? motion.machines[0]
  const clips = layer.rig?.clips ?? []
  const create = () => {
    let made: number | undefined
    update((current) => {
      const [next, id] = addMachine(current)
      made = id
      return addState(next, id, { kind: 'clip', id: clips[0].id }, clips[0].name)
    })
    setPicked(made)
    setSelected(null)
  }
  if (!machine) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 text-sm">
        <p className="text-muted-foreground max-w-sm text-center">
          A state machine decides which animation plays and how one turns into the next, such as
          from standing to waving when the model is clicked
        </p>
        <Button size="sm" onClick={create}>
          <Plus />
          New state machine
        </Button>
      </div>
    )
  }
  const issues = machineIssues(motion, machine, layer)
  const flawed = new Set(issues.flatMap(({ part }) => (part ? [`${part.kind}:${part.id}`] : [])))
  const connectStates = (from: number, to: number, when: 'request' | 'end') => {
    let made: number | undefined
    update((current) => {
      const [next, id] = connect(current, machine.id, from, to, when)
      made = id
      return next
    })
    if (made !== undefined) setSelected({ kind: 'transition', id: made })
  }
  return (
    <div className="grid h-full grid-cols-[11rem_minmax(0,1fr)_16rem] gap-3 text-xs">
      <div className="scrollbar-styled flex min-h-0 flex-col gap-3 overflow-y-auto">
        <div className="flex gap-1">
          <span id="motion-machine" className="sr-only">
            State machine
          </span>
          <SelectControl
            labelledBy="motion-machine"
            options={motion.machines.map(({ id, name }) => ({ value: String(id), label: name }))}
            value={String(machine.id)}
            onChange={(value) => {
              setPicked(Number(value))
              setSelected(null)
            }}
            triggerClassName={TRIGGER}
          />
          <IconButton size="sm" icon={Plus} aria-label="New state machine" onClick={create} />
          <IconButton
            size="sm"
            icon={Trash2}
            aria-label={`Remove ${machine.name}`}
            onClick={() =>
              update((current) => ({
                ...current,
                machines: current.machines.filter(({ id }) => id !== machine.id),
              }))
            }
          />
        </div>
        <Button
          size="xs"
          variant="outline"
          onClick={() =>
            update((current) =>
              addState(current, machine.id, { kind: 'clip', id: clips[0].id }, 'State'),
            )
          }
        >
          <Plus />
          Add state
        </Button>
        <div role="group" aria-label="Targets" className="space-y-0.5">
          <h3 className="text-muted-foreground font-semibold">Targets</h3>
          {machine.targets.map((target) => (
            <button
              key={target.id}
              type="button"
              aria-pressed={selected?.kind === 'target' && selected.id === target.id}
              onClick={() => setSelected({ kind: 'target', id: target.id })}
              className="hover:bg-accent aria-pressed:bg-accent focus-visible:ring-ring flex h-7 w-full items-center gap-1.5 rounded-md px-2 text-left outline-none focus-visible:ring-1"
            >
              <span className="truncate">{target.name}</span>
              {machine.initial === target.id && (
                <Flag className="ml-auto size-3 shrink-0" aria-label="Starts here" />
              )}
            </button>
          ))}
        </div>
        {issues.length > 0 && (
          <div role="group" aria-label="To put right" className="space-y-0.5">
            <h3 className="text-muted-foreground font-semibold">To put right</h3>
            {issues.map(({ text, part }) => (
              <button
                key={text}
                type="button"
                disabled={!part}
                onClick={() => part && setSelected(part)}
                className="text-destructive enabled:hover:bg-accent focus-visible:ring-ring w-full rounded-md px-2 py-1 text-left outline-none focus-visible:ring-1"
              >
                {text}
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="relative min-h-0 overflow-hidden rounded-md border">
        <MotionGraph
          machine={machine}
          selected={selected}
          flawed={flawed}
          onSelect={setSelected}
          onMove={(state, place) =>
            update(
              (current) =>
                changeMachine(current, machine.id, (edited) => ({
                  ...edited,
                  states: edited.states.map((s) => (s.id === state ? { ...s, place } : s)),
                })),
              `place:${state}`,
            )
          }
          onConnect={connectStates}
        />
        <IconButton
          size="sm"
          icon={AlignHorizontalDistributeCenter}
          aria-label="Arrange the states"
          title="Arrange"
          className="bg-background/90 absolute top-2 right-2"
          onClick={() => update((current) => changeMachine(current, machine.id, arrange))}
        />
      </div>
      <div className="scrollbar-styled min-h-0 overflow-y-auto">
        <MotionInspector
          layer={layer}
          motion={motion}
          machine={machine}
          selected={selected}
          onSelect={setSelected}
          change={(edit) => update((current) => changeMachine(current, machine.id, edit))}
          changeMotion={update}
        />
        {selected?.kind === 'state' && (
          <div className="mt-3 space-y-1.5">
            <InspectorRow label="Lead to">
              {(labelId) => (
                <SelectControl
                  labelledBy={labelId}
                  options={[
                    { value: '', label: 'Pick a state…' },
                    ...machine.states
                      .filter(({ id }) => id !== selected.id)
                      .flatMap(({ id, name }) => [
                        { value: `request:${id}`, label: `${name}, when asked` },
                        { value: `end:${id}`, label: `${name}, at the end` },
                      ]),
                  ]}
                  value=""
                  onChange={(value) => {
                    const [when, id] = value.split(':')
                    if (id)
                      connectStates(selected.id, Number(id), when === 'end' ? 'end' : 'request')
                  }}
                  triggerClassName={TRIGGER}
                />
              )}
            </InspectorRow>
          </div>
        )}
      </div>
    </div>
  )
}
