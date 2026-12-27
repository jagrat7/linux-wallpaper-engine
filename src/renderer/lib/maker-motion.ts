import type { MakerLayer } from '@wallpaperx/contracts/maker'
import {
  NO_MOTION,
  type MakerBlend,
  type MakerMachine,
  type MakerMotion,
  type MakerState,
  type MakerTransition,
} from '@wallpaperx/contracts/maker-motion'

export type ModelLayer = Extract<MakerLayer, { kind: 'model' }>
export type Selection =
  | { kind: 'state'; id: number }
  | { kind: 'transition'; id: number }
  | { kind: 'target'; id: number }

export const motionOf = (layer: ModelLayer): MakerMotion => layer.motion ?? NO_MOTION

/** Gives out ids no other part of the motion has. */
export function newIds(motion: MakerMotion) {
  let last = motion.lastId
  return { next: () => ++last, last: () => last }
}

/** A name not in use, with a number after it when it has to be. */
export function freeName(base: string, taken: readonly { name: string }[]) {
  let name = base
  for (let count = 2; taken.some((other) => other.name === name); count++) name = `${base} ${count}`
  return name
}

/** A state, which starts over when it ends if `loop`. */
export function addState(
  motion: MakerMotion,
  machineId: number,
  source: MakerState['source'],
  name: string,
  { loop = true, target = true } = {},
): MakerMotion {
  const ids = newIds(motion)
  return {
    ...motion,
    machines: motion.machines.map((machine) => {
      if (machine.id !== machineId) return machine
      const id = ids.next()
      const state: MakerState = {
        id,
        name: freeName(name, machine.states),
        source,
        rate: 1,
        repeats: [0, 0],
        place: openPlace(machine),
      }
      const own = target ? ids.next() : undefined
      return {
        ...machine,
        states: [...machine.states, state],
        initial: machine.targets.length === 0 && own ? own : machine.initial,
        targets: own
          ? [
              ...machine.targets,
              { id: own, name: freeName(state.name, machine.targets), entry: id },
            ]
          : machine.targets,
        transitions: loop
          ? [...machine.transitions, transition(ids.next(), [id], id)]
          : machine.transitions,
      }
    }),
    lastId: ids.last(),
  }
}

const STEP = [210, 110] as const
const openPlace = ({ states }: MakerMachine): [number, number] => {
  for (let slot = 0; ; slot++) {
    const place: [number, number] = [30 + (slot % 4) * STEP[0], 30 + Math.floor(slot / 4) * STEP[1]]
    const taken = states.some(
      ({ place: [x, y] }) =>
        Math.abs(x - place[0]) < STEP[0] - 40 && Math.abs(y - place[1]) < STEP[1] - 30,
    )
    if (!taken) return place
  }
}

/** A transition as Wallpaper Engine makes one: at once and over 0.3 seconds, or none when it loops. */
const transition = (id: number, from: number[], to: number, target?: number): MakerTransition => ({
  id,
  from,
  to,
  ...(target !== undefined && { target }),
  blend: from.length === 1 && from[0] === to ? 0 : 0.3,
  easing: 'linear',
  weight: 1,
  exit: 'now',
  start: 'beginning',
})

export function addMachine(motion: MakerMotion): [MakerMotion, number] {
  const ids = newIds(motion)
  const id = ids.next()
  const machine: MakerMachine = {
    id,
    name: freeName('State machine', motion.machines),
    initial: 0,
    targets: [],
    states: [],
    transitions: [],
  }
  return [{ ...motion, machines: [...motion.machines, machine], lastId: ids.last() }, id]
}

export const changeMachine = (
  motion: MakerMotion,
  id: number,
  change: (machine: MakerMachine) => MakerMachine,
): MakerMotion => ({
  ...motion,
  machines: motion.machines.map((machine) => (machine.id === id ? change(machine) : machine)),
})

/** Links two states: for a target when one leads to `to`, else for when `from` has played out. */
export function connect(
  motion: MakerMotion,
  machineId: number,
  from: number,
  to: number,
  when: 'request' | 'end',
): [MakerMotion, number] {
  const ids = newIds(motion)
  const id = ids.next()
  const next = changeMachine(motion, machineId, (machine) => {
    let { targets } = machine
    let target: number | undefined
    if (when === 'request') {
      target = targets.find(({ entry }) => entry === to)?.id
      if (target === undefined) {
        target = ids.next()
        const name = machine.states.find((state) => state.id === to)?.name ?? 'target'
        targets = [...targets, { id: target, name: freeName(name, targets), entry: to }]
      }
    }
    return {
      ...machine,
      targets,
      transitions: [...machine.transitions, transition(id, [from], to, target)],
    }
  })
  return [{ ...next, lastId: ids.last() }, id]
}

/** Whether a state starts over by itself when it ends. */
export const loops = (machine: MakerMachine, state: number) =>
  machine.transitions.some((way) => isLoop(way, state))
const isLoop = (way: MakerTransition, state: number) =>
  way.target === undefined && way.to === state && way.from.length === 1 && way.from[0] === state

export function setLoop(motion: MakerMotion, machineId: number, state: number, on: boolean) {
  if (on) return connect(motion, machineId, state, state, 'end')[0]
  return changeMachine(motion, machineId, (machine) => ({
    ...machine,
    transitions: machine.transitions.filter((way) => !isLoop(way, state)),
  }))
}

/** Takes a state, transition or target out, with what only led to or from it. */
export function removePart(machine: MakerMachine, { kind, id }: Selection): MakerMachine {
  if (kind === 'transition')
    return { ...machine, transitions: machine.transitions.filter((way) => way.id !== id) }
  if (kind === 'target') {
    const targets = machine.targets.filter((target) => target.id !== id)
    return {
      ...machine,
      targets,
      initial: machine.initial === id ? (targets[0]?.id ?? 0) : machine.initial,
      transitions: machine.transitions.filter((way) => way.target !== id),
    }
  }
  const targets = machine.targets.filter(({ entry }) => entry !== id)
  const gone = new Set(machine.targets.filter(({ entry }) => entry === id).map((t) => t.id))
  return {
    ...machine,
    states: machine.states.filter((state) => state.id !== id),
    targets,
    initial: gone.has(machine.initial) ? (targets[0]?.id ?? 0) : machine.initial,
    transitions: machine.transitions.flatMap((way) => {
      if (way.to === id || (way.target !== undefined && gone.has(way.target))) return []
      const from = way.from.filter((state) => state !== id)
      return from.length > 0 ? [{ ...way, from }] : []
    }),
  }
}

/** Places the states from left to right, by how many steps they are from the first. */
export function arrange(machine: MakerMachine): MakerMachine {
  const first = machine.targets.find(({ id }) => id === machine.initial)?.entry
  const depth = new Map<number, number>()
  let front = first === undefined ? [] : [first]
  for (let step = 0; front.length > 0; step++) {
    for (const id of front) depth.set(id, step)
    front = machine.transitions.flatMap((way) =>
      way.from.some((from) => depth.get(from) === step) && !depth.has(way.to) ? [way.to] : [],
    )
  }
  const last = Math.max(0, ...depth.values()) + 1
  const rows = new Map<number, number>()
  return {
    ...machine,
    states: machine.states.map((state) => {
      const column = depth.get(state.id) ?? last
      const row = rows.get(column) ?? 0
      rows.set(column, row + 1)
      return { ...state, place: [30 + column * STEP[0], 30 + row * STEP[1]] }
    }),
  }
}

/** What would keep a machine from playing as meant, in the words the editor shows. */
export function machineIssues(motion: MakerMotion, machine: MakerMachine, layer: ModelLayer) {
  const issues: { part?: Selection; text: string }[] = []
  const say = (text: string, part?: Selection) => issues.push({ text, part })
  const clips = new Set(layer.rig?.clips.map(({ id }) => id))
  const states = new Map(machine.states.map((state) => [state.id, state]))
  const markers = (state?: MakerState) => {
    const clip =
      state?.source.kind === 'blend'
        ? motion.blends.find(({ id }) => id === state.source.id)?.samples[0]?.clip
        : state?.source.id
    return motion.markers.filter((marker) => marker.clip === clip).map(({ name }) => name)
  }
  if (machine.states.length === 0) say('Add a state to begin')
  else if (machine.targets.length === 0) say('Add a target, so scripts can ask for a state')

  for (const state of machine.states) {
    const part: Selection = { kind: 'state', id: state.id }
    const { kind, id } = state.source
    if (kind === 'clip' ? !clips.has(id) : !motion.blends.some((blend) => blend.id === id))
      say(`${state.name} plays an animation that is gone`, part)
    if (machine.states.some((other) => other !== state && other.name === state.name))
      say(`Two states are named ${state.name}`, part)
  }
  for (const target of machine.targets) {
    const part: Selection = { kind: 'target', id: target.id }
    if (!states.has(target.entry)) say(`${target.name} leads to no state`, part)
    if (machine.targets.some((other) => other !== target && other.name === target.name))
      say(`Two targets are named ${target.name}`, part)
  }
  for (const way of machine.transitions) {
    const part: Selection = { kind: 'transition', id: way.id }
    const sources = way.from.map((id) => markers(states.get(id)))
    const next = markers(states.get(way.to))
    const shared = sources.every((names) => names.some((name) => next.includes(name)))
    const name = `${states.get(way.from[0])?.name} → ${states.get(way.to)?.name}`
    if (way.exit === 'common' && !shared) say(`${name}: the animations share no marker`, part)
    if (way.exit === 'marker' && !sources.every((names) => names.includes(way.exitMarker ?? '')))
      say(`${name}: not every animation has the marker it leaves at`, part)
    if (way.start === 'markers' && !shared)
      say(`${name}: without a shared marker it keeps the point of the cycle`, part)
  }
  const reached = new Set(machine.targets.map(({ entry }) => entry))
  for (const id of reached)
    for (const way of machine.transitions) if (way.from.includes(id)) reached.add(way.to)
  for (const state of machine.states)
    if (!reached.has(state.id))
      say(`Nothing leads to ${state.name}`, { kind: 'state', id: state.id })
  return issues
}

/** A blend of the first animations, by a new parameter from 0 to 1. */
export function addBlend(motion: MakerMotion, clips: readonly { id: number }[]): MakerMotion {
  const ids = newIds(motion)
  const parameter = {
    id: ids.next(),
    name: freeName('speed', motion.parameters),
    min: 0,
    max: 1,
    initial: 0,
  }
  const blend: MakerBlend = {
    id: ids.next(),
    name: freeName('Blend', motion.blends),
    parameters: [parameter.id],
    samples: clips.slice(0, 2).map(({ id }, index) => ({ clip: id, x: index })),
  }
  return {
    ...motion,
    parameters: [...motion.parameters, parameter],
    blends: [...motion.blends, blend],
    lastId: ids.last(),
  }
}

/** The parameters a blend, or any state of a machine, mixes by. */
export function parametersOf(motion: MakerMotion, kind: 'blend' | 'machine', id: number) {
  const blends =
    kind === 'blend'
      ? [id]
      : (motion.machines.find((machine) => machine.id === id)?.states ?? []).flatMap(({ source }) =>
          source.kind === 'blend' ? [source.id] : [],
        )
  const used = new Set(
    motion.blends.filter((blend) => blends.includes(blend.id)).flatMap((blend) => blend.parameters),
  )
  return motion.parameters.filter((parameter) => used.has(parameter.id))
}
