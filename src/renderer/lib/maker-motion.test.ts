import { describe, expect, it } from 'vite-plus/test'
import { NO_MOTION, type MakerMotion } from '@wallpaperx/contracts/maker-motion'
import {
  addBlend,
  addMachine,
  addState,
  arrange,
  changeMachine,
  connect,
  machineIssues,
  parametersOf,
  removePart,
  type ModelLayer,
} from './maker-motion'

const clips = [
  { id: 1, name: 'Idle' },
  { id: 2, name: 'Walk' },
]
const layer: ModelLayer = {
  kind: 'model',
  id: 5,
  name: 'Person',
  visible: true,
  origin: [0, 0],
  model: 'models/person.mdl',
  extent: 1,
  size: 100,
  rotation: [0, 0, 0],
  rig: { clips, animations: [] },
}
/** Idle and walk, each of which loops, with a request from one to the other. */
const person = () => {
  let [motion, id] = addMachine(NO_MOTION)
  motion = addState(motion, id, { kind: 'clip', id: 1 }, 'Idle')
  motion = addState(motion, id, { kind: 'clip', id: 2 }, 'Walk')
  const [idle, walk] = motion.machines[0].states
  const [linked, way] = connect(motion, id, idle.id, walk.id, 'request')
  return { motion: linked, id, idle, walk, way }
}
const texts = (motion: MakerMotion) =>
  machineIssues(motion, motion.machines[0], layer).map(({ text }) => text)

describe('state machines', () => {
  it('start with the first state’s target, and asking for a state uses its own', () => {
    const { motion, walk, way } = person()
    const [machine] = motion.machines
    expect(machine.targets.map(({ name }) => name)).toEqual(['Idle', 'Walk'])
    expect(machine.initial).toBe(machine.targets[0].id)
    expect(machine.transitions.find(({ id }) => id === way)).toMatchObject({
      to: walk.id,
      target: machine.targets[1].id,
      blend: 0.3,
    })
    expect(texts(motion)).toEqual([])
  })

  it('never use an id twice', () => {
    const { motion } = person()
    const [machine] = motion.machines
    const parts = [machine, ...machine.states, ...machine.targets, ...machine.transitions]
    const ids = parts.map(({ id }) => id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(motion.lastId).toBe(Math.max(...ids))
  })

  it('lose what led to a state with it', () => {
    const { motion, id, walk, idle } = person()
    const next = changeMachine(motion, id, (machine) =>
      removePart(machine, { kind: 'state', id: walk.id }),
    )
    const [machine] = next.machines
    expect(machine.states).toEqual([idle])
    expect(machine.targets.map(({ entry }) => entry)).toEqual([idle.id])
    expect(machine.transitions).toHaveLength(1)
    expect(texts(next)).toEqual([])
  })

  it('tell what is wrong with them', () => {
    const { motion, id, idle, way } = person()
    const broken = changeMachine(motion, id, (machine) => ({
      ...removePart(machine, { kind: 'target', id: machine.targets[1].id }),
      states: machine.states.map((state) =>
        state.id === idle.id ? { ...state, source: { kind: 'clip', id: 99 } } : state,
      ),
    }))
    expect(texts(broken)).toEqual(['Idle plays an animation that is gone', 'Nothing leads to Walk'])
    const marked = changeMachine(motion, id, (machine) => ({
      ...machine,
      transitions: machine.transitions.map((t) => (t.id === way ? { ...t, exit: 'common' } : t)),
    }))
    expect(texts(marked)).toEqual(['Idle → Walk: the animations share no marker'])
    const markers = [1, 2].map((clip) => ({ clip, name: 'left', frame: 3 }))
    expect(texts({ ...marked, markers })).toEqual([])
  })

  it('are laid out from the first state on', () => {
    const { motion } = person()
    const [idle, walk] = arrange(motion.machines[0]).states
    expect(walk.place[0]).toBeGreaterThan(idle.place[0])
    expect(walk.place[1]).toBe(idle.place[1])
  })
})

it('a blend brings its parameter to the machines that play it', () => {
  const { motion, id } = person()
  const blended = addBlend(motion, clips)
  const [blend] = blended.blends
  expect(blend.samples).toEqual([
    { clip: 1, x: 0 },
    { clip: 2, x: 1 },
  ])
  expect(parametersOf(blended, 'machine', id)).toEqual([])
  const played = addState(blended, id, { kind: 'blend', id: blend.id }, 'Move')
  expect(parametersOf(played, 'machine', id).map(({ name }) => name)).toEqual(['speed'])
  expect(parametersOf(played, 'blend', blend.id)).toHaveLength(1)
})
