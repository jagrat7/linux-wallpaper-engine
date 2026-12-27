import {
  MakerParticleSystem,
  PARTICLE_ELEMENTS,
  PARTICLE_GROUPS,
  PARTICLE_SYSTEM_FIELDS,
  type ParticleValues,
} from '@wallpaperx/contracts/maker-particles'
import type { MakerDocument } from '@wallpaperx/contracts/maker'
import {
  isParticleFieldShown,
  particleValue,
  withParticleDefaults,
} from '@wallpaperx/maker-particles'
import { Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'
import { addParticleLayer, layerBox } from './maker'
import {
  addChild,
  addElement,
  changeSystemAt,
  duplicateElement,
  elementNote,
  moveElement,
  neededLinks,
  newParticleSystem,
  offeredElements,
  setParticleSystem,
  setParticleValue,
  systemAt,
  trimChildren,
} from './maker-particles'

const blank: MakerDocument = {
  version: 1,
  title: 'particles',
  width: 640,
  height: 360,
  layers: [],
  properties: [],
}

const type = (group: (typeof PARTICLE_GROUPS)[number], name: string) =>
  PARTICLE_ELEMENTS[group].find((entry) => entry.name === name)!
const shownKeys = (values: ParticleValues, fields: ReturnType<typeof type>['fields']) =>
  fields.filter((field) => isParticleFieldShown(values, fields, field)).map(({ key }) => key)
const names = (system: MakerParticleSystem) => system.operator.map(({ name }) => name)

describe('particle element fields', () => {
  it('changes one bit of the flags and keeps the others', () => {
    const { fields } = type('emitter', 'sphererandom')
    const periodic = fields.find((field) => field.control === 'bool' && field.bit === 4)!
    const values = setParticleValue({ flags: 2 }, fields, periodic, true)
    expect(values).toEqual({ flags: 6 })
    expect(shownKeys(values, fields)).toContain('minperiodicdelay')
    expect(shownKeys({ flags: 2 }, fields)).not.toContain('minperiodicdelay')
  })

  it('starts from the bits Wallpaper Engine turns on when a file has no flags', () => {
    const { fields } = type('operator', 'controlpointattract')
    const settles = fields.find((field) => field.control === 'bool' && field.bit === 2)!
    const deletes = fields.find((field) => field.control === 'bool' && field.bit === 1)!
    expect(particleValue({}, fields, settles)).toBe(true)
    expect(setParticleValue({}, fields, deletes, true)).toEqual({ flags: 3 })
  })

  it('asks a remap for the range its input has: one number or three', () => {
    const { fields } = type('operator', 'remapvalue')
    const range = (input: string) =>
      fields
        .filter((field) => field.key === 'inputrangemin')
        .filter((field) => isParticleFieldShown({ input }, fields, field))
        .map(({ control }) => control)
    expect(range('distancetocamera')).toEqual(['number'])
    expect(range('velocity')).toEqual(['vector'])
  })

  it('writes out what the editor shows, as every renderer has defaults of its own', () => {
    const { fields } = type('operator', 'colorchange')
    expect(withParticleDefaults({}, fields)).toMatchObject({ endvalue: '0 0 0' })
    const remap = type('operator', 'remapvalue').fields
    expect(withParticleDefaults({ input: 'velocity' }, remap)).toMatchObject({
      input: 'velocity',
      inputrangemin: '0 0 0',
      flags: 0,
    })
    expect(withParticleDefaults({}, PARTICLE_SYSTEM_FIELDS).maxcount).toBe(500)
  })

  it('lists every element once, with a default its control can show', () => {
    for (const group of PARTICLE_GROUPS) {
      const listed = PARTICLE_ELEMENTS[group].map(({ name }) => name)
      expect(new Set(listed).size).toBe(listed.length)
      for (const { fields } of PARTICLE_ELEMENTS[group]) {
        for (const field of fields) {
          if (field.control === 'select')
            expect(field.options.map(({ value }) => value)).toContain(field.default)
          if (field.control === 'vector')
            expect(field.default.split(' ')).toHaveLength(field.axes.length)
        }
      }
    }
  })
})

describe('editing a particle system', () => {
  it('adds, copies and orders operators, and has one renderer', () => {
    let system = addElement(newParticleSystem(), 'operator', 'turbulence')
    const { id } = system.operator[2]
    system = moveElement(duplicateElement(system, 'operator', id), 'operator', id, -1)
    expect(names(system)).toEqual(['movement', 'turbulence', 'alphafade', 'turbulence'])
    expect(new Set(system.operator.map((element) => element.id)).size).toBe(4)
    expect(addElement(system, 'renderer', 'rope').renderer.map(({ name }) => name)).toEqual([
      'rope',
    ])
  })

  it('edits a child inside a child, and survives being saved', () => {
    const nested = addChild(newParticleSystem(), 'Inner', newParticleSystem())
    const system = addChild(newParticleSystem(), 'Outer', nested)
    const path = [system.children[0].id, nested.children[0].id]
    const edited = changeSystemAt(system, path, (inner) =>
      addElement(inner, 'emitter', 'layerpath'),
    )
    expect(systemAt(edited, path)?.emitter).toHaveLength(2)
    expect(systemAt(system, path)?.emitter).toHaveLength(1)
    expect(neededLinks(edited)).toEqual(new Set(['path']))
    expect(systemAt(edited, [99])).toBeNull()
    const saved: unknown = JSON.parse(JSON.stringify(edited))
    expect(Schema.decodeUnknownSync(MakerParticleSystem)(saved)).toEqual(edited)
  })

  it('says why an element does nothing', () => {
    let system = addElement(newParticleSystem(), 'operator', 'movementpath')
    expect(elementNote(system, 'operator', system.operator[0])).toBeUndefined()
    expect(elementNote(system, 'operator', system.operator[2])).toContain('first')
    system = { ...system, operator: [] }
    expect(elementNote(system, 'initializer', system.initializer[2])).toContain('Movement')
  })

  it('says which child systems an element works in', () => {
    const system = addElement(newParticleSystem(), 'operator', 'inheritvaluefromevent')
    const note = (childType: string) =>
      elementNote(system, 'operator', system.operator[2], childType)
    expect(note('static')).toContain('Event follow')
    expect(note('eventfollow')).toBeUndefined()
  })

  it('adds a preset only as deep as the renderer reads', () => {
    const chain = addChild(
      newParticleSystem(),
      'One',
      addChild(newParticleSystem(), 'Two', newParticleSystem()),
    )
    const trimmed = trimChildren(chain, 1)
    expect(trimmed.children).toHaveLength(1)
    expect(trimmed.children[0].system.children).toEqual([])
  })

  it('offers only what the installed renderer draws', () => {
    const offered = (canDraw: boolean) =>
      offeredElements('emitter', canDraw, false).map(({ name }) => name)
    expect(offered(false)).toEqual(['sphererandom', 'boxrandom'])
    expect(offered(true)).toContain('layerpath')
    const events = offeredElements('operator', true, false).map(({ name }) => name)
    expect(events).not.toContain('inheritvaluefromevent')
  })

  it('keeps the projection a layer had set for its preset, both ways', () => {
    const [layer] = addParticleLayer(blank, 'snow-1').layers
    if (layer.kind !== 'particle') throw new Error('expected particles')
    const document = { ...blank, layers: [{ ...layer, perspective: true }] }
    const system = addChild(newParticleSystem(), 'Child', newParticleSystem())
    const [own] = setParticleSystem(document, layer.id, system).layers
    if (own.kind !== 'particle' || !own.system) throw new Error('expected a system')
    expect(own.system.values.flags).toBe(4)
    expect(own.system.children[0].system.values.flags).toBe(4)
    expect(layerBox({ ...own, system: undefined }, document).perspective).toBe(true)
  })

  it('takes the projection from a system of its own', () => {
    const document = addParticleLayer(blank, 'custom')
    const [layer] = document.layers
    expect(layerBox(layer, document).perspective).toBeUndefined()
    if (layer.kind !== 'particle' || !layer.system) throw new Error('expected a system')
    const deep = { ...layer, system: { ...layer.system, values: { flags: 4 } } }
    expect(layerBox(deep, document).perspective).toBe(true)
  })
})
