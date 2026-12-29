import {
  PARTICLE_ELEMENTS,
  PARTICLE_GROUPS,
  PARTICLE_PERSPECTIVE,
  type MakerParticleElement,
  type MakerParticleSystem,
  type ParticleElementType,
  type ParticleField,
  type ParticleGroup,
  type ParticleValue,
  type ParticleValues,
} from '@wallpaperx/contracts/maker-particles'
import type { MakerDocument, MakerLayer } from '@wallpaperx/contracts/maker'
import { defaultFlags, findElementType } from '@wallpaperx/maker-particles'
import { changeLayer } from './maker'

export type ParticleLayer = Extract<MakerLayer, { kind: 'particle' }>

export const elementLabel = (group: ParticleGroup, name: string): string =>
  findElementType(group, name)?.label ?? name

export function setParticleValue(
  values: ParticleValues,
  fields: readonly ParticleField[],
  field: ParticleField,
  value: ParticleValue | undefined,
): ParticleValues {
  if (field.control === 'bool' && field.bit) {
    const flags = Number(values.flags ?? defaultFlags(fields))
    const on = value ?? field.default
    return { ...values, flags: on ? flags | field.bit : flags & ~field.bit }
  }
  if (value === undefined) {
    const { [field.key]: _reset, ...rest } = values
    return rest
  }
  return { ...values, [field.key]: value }
}

const nextId = (system: MakerParticleSystem): number =>
  Math.max(
    0,
    ...PARTICLE_GROUPS.flatMap((group) => system[group].map(({ id }) => id)),
    ...system.children.map(({ id }) => id),
  ) + 1

/** The start of a system made from nothing: slow round lights, as Wallpaper Engine's own is. */
export const newParticleSystem = (): MakerParticleSystem => ({
  material: { texture: 'particle/halo', values: {} },
  values: { maxcount: 500 },
  renderer: [{ id: 1, name: 'sprite', values: {} }],
  emitter: [{ id: 2, name: 'sphererandom', values: { rate: 20 } }],
  initializer: [
    { id: 3, name: 'lifetimerandom', values: { min: 3, max: 5 } },
    { id: 4, name: 'sizerandom', values: { min: 50, max: 200 } },
    { id: 5, name: 'velocityrandom', values: { min: '-50 -50 0', max: '50 50 0' } },
    { id: 6, name: 'colorrandom', values: { min: '255 255 255', max: '255 255 255' } },
  ],
  operator: [
    { id: 7, name: 'movement', values: {} },
    { id: 8, name: 'alphafade', values: {} },
  ],
  points: {},
  children: [],
})

/** The elements a group's Add menu has: those the renderer draws and this system can use. */
export const offeredElements = (
  group: ParticleGroup,
  canDraw: boolean,
  isChild: boolean,
): readonly ParticleElementType[] =>
  PARTICLE_ELEMENTS[group].filter((type) => (canDraw || !type.recent) && (isChild || !type.child))

export const addElement = (
  system: MakerParticleSystem,
  group: ParticleGroup,
  name: string,
): MakerParticleSystem => ({
  ...system,
  // A system has one renderer, so another takes its place
  [group]: [
    ...(group === 'renderer' ? [] : system[group]),
    { id: nextId(system), name, values: {} },
  ],
})

export const changeElement = (
  system: MakerParticleSystem,
  group: ParticleGroup,
  id: number,
  edit: (element: MakerParticleElement) => MakerParticleElement,
): MakerParticleSystem => ({
  ...system,
  [group]: system[group].map((element) => (element.id === id ? edit(element) : element)),
})

export const removeElement = (
  system: MakerParticleSystem,
  group: ParticleGroup,
  id: number,
): MakerParticleSystem => ({
  ...system,
  [group]: system[group].filter((element) => element.id !== id),
})

export function duplicateElement(
  system: MakerParticleSystem,
  group: ParticleGroup,
  id: number,
): MakerParticleSystem {
  const index = system[group].findIndex((element) => element.id === id)
  if (index < 0) return system
  const copy = { ...system[group][index], id: nextId(system) }
  return { ...system, [group]: system[group].toSpliced(index + 1, 0, copy) }
}

/** Moves an element one place up or down; operators run from top to bottom. */
export function moveElement(
  system: MakerParticleSystem,
  group: ParticleGroup,
  id: number,
  by: -1 | 1,
): MakerParticleSystem {
  const elements = system[group]
  const from = elements.findIndex((element) => element.id === id)
  const to = from + by
  if (from < 0 || to < 0 || to >= elements.length) return system
  return {
    ...system,
    [group]: elements.with(from, elements[to]).with(to, elements[from]),
  }
}

export const addChild = (
  system: MakerParticleSystem,
  name: string,
  child: MakerParticleSystem,
): MakerParticleSystem => ({
  ...system,
  children: [...system.children, { id: nextId(system), name, values: {}, system: child }],
})

/** A system with no more than this many levels of children below it. */
export const trimChildren = (system: MakerParticleSystem, levels: number): MakerParticleSystem => ({
  ...system,
  children:
    levels > 0
      ? system.children.map((child) => ({
          ...child,
          system: trimChildren(child.system, levels - 1),
        }))
      : [],
})

/** The system a list of child ids leads to; null once one of them is gone. */
export const systemAt = (
  system: MakerParticleSystem,
  path: readonly number[],
): MakerParticleSystem | null =>
  path.reduce<MakerParticleSystem | null>(
    (current, id) => current?.children.find((child) => child.id === id)?.system ?? null,
    system,
  )

export function changeSystemAt(
  system: MakerParticleSystem,
  [id, ...rest]: readonly number[],
  edit: (system: MakerParticleSystem) => MakerParticleSystem,
): MakerParticleSystem {
  if (id === undefined) return edit(system)
  return {
    ...system,
    children: system.children.map((child) =>
      child.id === id ? { ...child, system: changeSystemAt(child.system, rest, edit) } : child,
    ),
  }
}

const CHILD_TYPES: Record<string, string> = {
  eventfollow: 'Event follow',
  eventspawn: 'Event spawn',
  eventdeath: 'Event death',
}

/** Why an element does nothing the way the system is, if it does. */
export function elementNote(
  system: MakerParticleSystem,
  group: ParticleGroup,
  element: MakerParticleElement,
  /** How the system starts, when it is another one's child. */
  childType?: ParticleValue,
): string | undefined {
  const type = findElementType(group, element.name)
  if (!type) return 'This element can’t be edited here. It stays as it is.'
  if (type.child && !type.child.includes(String(childType))) {
    return `Only works in a child of type ${type.child.map((name) => CHILD_TYPES[name]).join(' or ')}.`
  }
  const movers = system.operator.filter(
    ({ name }) => name === 'movement' || name === 'movementpath',
  )
  if (movers.indexOf(element) > 0) {
    return 'Only the first Movement or Move along path is used.'
  }
  if (type.needs && !type.needs.some((name) => system.operator.some((op) => op.name === name))) {
    return `Add ${elementLabel('operator', type.needs[0])} for this to do anything.`
  }
  return undefined
}

/** The kinds of layer the elements of a system and its children need picked. */
export function neededLinks(system: MakerParticleSystem): Set<'path' | 'image'> {
  const links = new Set(system.children.flatMap((child) => [...neededLinks(child.system)]))
  for (const group of PARTICLE_GROUPS) {
    for (const { name } of system[group]) {
      const link = findElementType(group, name)?.link
      if (link) links.add(link)
    }
  }
  return links
}

/** Sets the projection of a system and its children, each of which reads its own flag. */
const withPerspective = (system: MakerParticleSystem, on: boolean): MakerParticleSystem => {
  const flags = Number(system.values.flags ?? 0)
  return {
    ...system,
    values: {
      ...system.values,
      flags: on ? flags | PARTICLE_PERSPECTIVE : flags & ~PARTICLE_PERSPECTIVE,
    },
    children: system.children.map((child) => ({
      ...child,
      system: withPerspective(child.system, on),
    })),
  }
}

/**
 * Gives a particle layer a system of its own, with the projection the layer had set for its
 * preset. The layer keeps that setting for when it goes back to the preset.
 */
export const setParticleSystem = (
  document: MakerDocument,
  layerId: number,
  system: MakerParticleSystem,
): MakerDocument =>
  changeLayer(document, layerId, (layer) =>
    layer.kind === 'particle'
      ? {
          ...layer,
          system:
            layer.perspective === undefined ? system : withPerspective(system, layer.perspective),
        }
      : layer,
  )
