import {
  PARTICLE_ELEMENTS,
  type MakerParticleSystem,
  type ParticleField,
  type ParticleGroup,
  type ParticleValue,
  type ParticleValues,
} from '@wallpaperx/contracts/maker-particles'

/**
 * The control points a timeline or script can move: those set up in the system, but not the ones
 * that follow the pointer. Each is `controlpoint1` and so on in the layer's `instanceoverride`.
 */
export const movableParticlePoints = (system: MakerParticleSystem | undefined) =>
  Object.entries(system?.points ?? {}).flatMap(([id, values]) =>
    id === '0' || (Number(values.flags ?? 0) & 1) !== 0
      ? []
      : [
          {
            id,
            key: `controlpoint${id}`,
            offset: String(values.offset ?? '0 0 0'),
            /** Placed on the canvas from where the layer starts, instead of moving with it. */
            worldspace: (Number(values.flags ?? 0) & 2) !== 0,
          },
        ],
  )

/** What an element is; one from a newer Wallpaper Engine the table lacks has none. */
export const findElementType = (group: ParticleGroup, name: string) =>
  // An older spelling of the same element, without its ring
  PARTICLE_ELEMENTS[group].find((type) => type.name === (name === 'vortex' ? 'vortex_v2' : name))

const isOn = (value: ParticleValue | undefined) =>
  typeof value === 'string' ? value !== '' && value !== '0' : Boolean(value)

/** The bits a set of fields turns on when the file has no `flags`. */
export const defaultFlags = (fields: readonly ParticleField[]): number =>
  fields.reduce(
    (flags, field) =>
      field.control === 'bool' && field.bit && field.default ? flags | field.bit : flags,
    0,
  )

/** A field's value: a bit of the flags, else what the values hold or the default. */
export function particleValue(
  values: ParticleValues,
  fields: readonly ParticleField[],
  field: ParticleField,
): ParticleValue {
  if (field.control === 'bool') {
    if (!field.bit) return isOn(values[field.key] ?? field.default)
    return (Number(values.flags ?? defaultFlags(fields)) & field.bit) !== 0
  }
  return values[field.key] ?? field.default
}

export const isParticleFieldShown = (
  values: ParticleValues,
  fields: readonly ParticleField[],
  field: ParticleField,
): boolean =>
  (field.when ?? []).every(({ key, is, bit, not }) => {
    const source = fields.find((candidate) => candidate.key === key)
    const value = values[key] ?? (source && particleValue(values, fields, source))
    const holds = bit
      ? (Number(values[key] ?? defaultFlags(fields)) & bit) !== 0
      : is
        ? is.some((entry) => String(entry) === String(value))
        : isOn(value)
    return holds !== Boolean(not)
  })

/**
 * The values with every setting the editor shows written out. Wallpaper Engine and each version of
 * the renderer fill in their own defaults, and those differ.
 */
export function withParticleDefaults(
  values: ParticleValues,
  fields: readonly ParticleField[],
): ParticleValues {
  const complete: Record<string, ParticleValue> = { ...values }
  for (const field of fields) {
    if (complete[field.key] !== undefined || !isParticleFieldShown(values, fields, field)) continue
    complete[field.key] =
      field.control === 'bool' && field.bit ? defaultFlags(fields) : field.default
  }
  return complete
}
