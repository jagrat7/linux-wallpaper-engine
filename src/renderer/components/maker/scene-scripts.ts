import {
  findMakerEffect,
  makerLayerEffects,
  takesMakerEffects,
  MAKER_HDR_OPTIONS,
  MAKER_SCENE_OPTIONS,
  MAKER_SCENE_SECTIONS,
  PARTICLE_SCRIPT_KEYS,
  type MakerValue,
  type MakerSceneSettings,
  isMakerPropertyActive,
  type MakerDocument,
  type MakerLayer,
  type MakerEffectInstance,
  type ScriptControl,
} from '@wallpaperx/contracts/maker'
import { movableParticlePoints } from '@wallpaperx/maker-particles'
import {
  freeName,
  layerCovers,
  layerLabel,
  makerPropertyLabel,
  propertyValue,
  pruneProperties,
} from '@/lib/maker'

export type ScriptValues = Record<string, MakerValue>

export interface ScriptTarget {
  id: string
  owner: number
  key: string
  group: string
  label: string
  type: string
  source: string
  modules: string[]
  /** The values picked for what the script declares with createScriptProperties. */
  values: ScriptValues
  /** The user properties that drive any of them. */
  bindings: Record<string, string>
}

// What a layer that covers everything has none of
const PLACE_KEYS = ['origin', 'scale', 'angles', 'parallaxDepth']

/** The renderer names modules by field and layer id, with one module per material pass. */
export function scriptTargets(
  layers: MakerLayer[],
  scene?: MakerSceneSettings,
  {
    own,
    followsHdr = false,
    canDrawParticles = true,
  }: {
    /** The project's own effects. */
    own?: MakerDocument['effects']
    /** Whether the renderer runs scripts on HDR and its bloom. */
    followsHdr?: boolean
    /** Whether the renderer moves a particle system's control points. */
    canDrawParticles?: boolean
  } = {},
) {
  const targets: ScriptTarget[] = []
  for (const layer of layers) {
    if (layer.kind === 'path' || layer.kind === 'kept') continue
    const add = (key: string, label: string, type: string, module = key) => {
      if (layerCovers(layer) && PLACE_KEYS.includes(key)) return
      const id = key + '_' + layer.id
      targets.push({
        id,
        owner: layer.id,
        key,
        group: layerLabel(layer),
        label,
        type,
        source: layer.scripts?.[key] ?? '',
        modules: [module + '_' + layer.id],
        values: layer.scriptProperties?.[key] ?? {},
        bindings: layer.scriptBindings?.[key] ?? {},
      })
    }
    if (layer.kind === 'sound') {
      if (layer.visible) add('volume', 'Volume', 'Number · 0–1')
      continue
    }
    if (layer.kind === 'particle') {
      for (const key of PARTICLE_SCRIPT_KEYS) {
        const label =
          key === 'colorn'
            ? 'Color'
            : key === 'alpha'
              ? 'Opacity'
              : key[0].toUpperCase() + key.slice(1)
        add(key, label, key === 'colorn' ? 'Vec3 · RGB, 0–1' : 'Number')
      }
      for (const { id, key } of canDrawParticles ? movableParticlePoints(layer.system) : [])
        add(key, `Control point ${id}`, 'Vec3 · Y increases upwards')
    }
    if (layer.kind === 'text') {
      add('text', 'Text', 'String')
      add('pointsize', 'Size', 'Number', 'pointSize')
    }
    if (layer.kind !== 'particle' && layer.kind !== 'group') {
      if (layer.kind !== 'light') add('alpha', 'Opacity', 'Number')
      add('color', 'Color', 'Vec3 · RGB, 0–1')
    }
    if (layer.kind === 'light') add('intensity', 'Strength', 'Number')
    else add('scale', 'Scale', 'Vec3')
    if (layer.kind === 'image') add('brightness', 'Brightness', 'Number')
    if (!('follow' in layer && layer.follow?.align)) add('angles', 'Rotation', 'Vec3 · degrees')
    add('visible', 'Shown', 'Boolean')
    if (!('follow' in layer && layer.follow))
      add('origin', 'Position', 'Vec3 · Y increases upwards')
    if (layer.kind === 'image' || layer.kind === 'solid' || layer.kind === 'particle')
      add('parallaxDepth', 'Parallax depth', 'Vec2')
    for (const effect of makerLayerEffects(layer)) {
      const definition = findMakerEffect(effect.effect, own)
      if (!definition) continue
      targets.push({
        id: 'visible_' + effect.id,
        owner: effect.id,
        key: 'visible',
        group: layerLabel(layer) + ' / ' + definition.name,
        label: 'Shown',
        type: 'Boolean',
        source: effect.scripts?.visible ?? '',
        values: effect.scriptProperties?.visible ?? {},
        bindings: effect.scriptBindings?.visible ?? {},
        modules: [`effect_${effect.id}_visible_${layer.id}`],
      })
      for (const property of definition.properties) {
        if (property.target !== 'value' || !isMakerPropertyActive(effect, definition, property))
          continue
        const { key, control } = property
        targets.push({
          id: key + '_' + effect.id,
          owner: effect.id,
          key,
          group: layerLabel(layer) + ' / ' + definition.name,
          label: makerPropertyLabel(definition, property),
          type:
            control === 'color'
              ? 'Vec3 · RGB, 0–1'
              : property.control === 'vector'
                ? 'Vec' + property.size
                : control === 'bool'
                  ? 'Boolean'
                  : 'Number',
          values: effect.scriptProperties?.[key] ?? {},
          bindings: effect.scriptBindings?.[key] ?? {},
          source: effect.scripts?.[key] ?? '',
          modules: property.passes.map(
            (index) => `effect_${effect.id}_${index}_${key}_${layer.id}`,
          ),
        })
      }
    }
  }
  for (const { title, toggle, options } of MAKER_SCENE_SECTIONS) {
    for (const option of toggle ? [toggle, ...options] : options) {
      const { key, label, control } = option
      if (!followsHdr && MAKER_HDR_OPTIONS.includes(key)) continue
      const source = scene?.scripts?.[key] ?? ''
      const active = isMakerPropertyActive(
        { values: scene?.values ?? {} },
        { properties: MAKER_SCENE_OPTIONS },
        option,
      )
      // A scripted toggle can turn the section on, so its options count too
      if (!active && !source && !(toggle && scene?.scripts?.[toggle.key])) continue
      targets.push({
        id: key + '_0',
        owner: 0,
        key,
        group: 'Scene / ' + title,
        label,
        type: control === 'bool' ? 'Boolean' : control === 'color' ? 'Vec3 · RGB, 0–1' : 'Number',
        source,
        values: scene?.scriptProperties?.[key] ?? {},
        bindings: scene?.scriptBindings?.[key] ?? {},
        modules: [key + '_0'],
      })
    }
  }
  return targets
}

/** Values to show in the wallpaper's settings from now on, by the control that declares them, or not. */
export type ScriptExposure = Record<string, ScriptControl | null>

export interface ScriptDrafts {
  sources: Record<string, string>
  picks: Record<string, ScriptValues>
  exposed: Record<string, ScriptExposure>
}

export const NO_DRAFTS: ScriptDrafts = { sources: {}, picks: {}, exposed: {} }

/** A user property for a value a script declares. It starts at the value picked for it. */
function exposedProperty(name: string, title: string, control: ScriptControl, value: MakerValue) {
  const base = { name, text: `${title}: ${control.label}`, value: propertyValue(value) }
  switch (control.kind) {
    case 'slider':
      return {
        ...base,
        type: 'slider',
        min: control.min,
        max: control.max,
        step: control.step,
      } as const
    case 'combo':
      return { ...base, type: 'combo', options: control.options } as const
    case 'text':
      return { ...base, type: 'textinput' } as const
    default:
      return { ...base, type: control.kind } as const
  }
}

/** Apply just the edited modules as one undo step. Empty source detaches a script. */
export function withScripts(
  document: MakerDocument,
  targets: ScriptTarget[],
  { sources, picks, exposed }: ScriptDrafts,
): MakerDocument {
  let properties = document.properties
  function update<T extends MakerLayer | MakerEffectInstance | MakerSceneSettings>(
    owner: T,
    ownerId: number,
  ): T {
    const edits = targets.filter(
      ({ owner: of, id }) =>
        of === ownerId && [sources, picks, exposed].some((drafts) => Object.hasOwn(drafts, id)),
    )
    if (!edits.length) return owner
    const scripts = { ...owner.scripts }
    const scriptProperties = { ...owner.scriptProperties }
    const scriptBindings = { ...owner.scriptBindings }
    for (const { key, id, source, values, bindings, group } of edits) {
      const script = sources[id] ?? source
      const picked = { ...(picks[id] ?? values) }
      const bound = { ...bindings }
      for (const [name, control] of Object.entries(exposed[id] ?? {})) {
        delete bound[name]
        if (!control) continue
        // The renderer needs a value to start from, picked or not
        const value = (picked[name] ??= control.value)
        const free = freeName(
          { ...document, properties },
          `${key}_${name}`.toLowerCase().replace(/[^a-z0-9_]+/g, '_'),
        )
        properties = [...properties, exposedProperty(free, group, control, value)]
        bound[name] = free
      }
      // The renderer won't read a value that is bound but not there
      for (const name of Object.keys(bound)) {
        const value = picked[name] ?? values[name]
        if (value === undefined) delete bound[name]
        else picked[name] = value
      }
      // The setting and the script start out the same
      properties = properties.map((property) => {
        const name = Object.keys(bound).find((name) => bound[name] === property.name)
        const value = name === undefined ? undefined : picks[id]?.[name]
        return value === undefined ? property : { ...property, value: propertyValue(value) }
      })
      const keep = <V>(record: Record<string, V>, value: V, kept: boolean) => {
        if (kept) record[key] = value
        else delete record[key]
      }
      const attached = !!script.trim()
      keep(scripts, script, attached)
      keep(scriptProperties, picked, attached && Object.keys(picked).length > 0)
      keep(scriptBindings, bound, attached && Object.keys(bound).length > 0)
    }
    const some = <V>(record: Record<string, V>) => (Object.keys(record).length ? record : undefined)
    return {
      ...owner,
      scripts: some(scripts),
      scriptProperties: some(scriptProperties),
      scriptBindings: some(scriptBindings),
    }
  }
  const settings = document.scene ?? { values: {} }
  const scene = update(settings, 0)
  const layers = document.layers.map((layer) =>
    takesMakerEffects(layer) && layer.effects
      ? {
          ...update(layer, layer.id),
          effects: layer.effects.map((effect) => update(effect, effect.id)),
        }
      : update(layer, layer.id),
  )
  return pruneProperties({
    ...document,
    ...(scene !== settings && { scene }),
    layers,
    properties,
  })
}
