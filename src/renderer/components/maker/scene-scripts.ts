import {
  findMakerEffect,
  isMakerPropertyActive,
  type MakerDocument,
  type MakerLayer,
  type MakerEffectInstance,
} from '@wallpaperx/contracts/maker'
import { layerLabel, makerPropertyLabel } from '@/lib/maker'

export interface ScriptTarget {
  id: string
  owner: number
  key: string
  group: string
  label: string
  type: string
  source: string
  modules: string[]
}

/** The renderer names modules by field and layer id, with one module per material pass. */
export function scriptTargets(layers: MakerLayer[]) {
  const targets: ScriptTarget[] = []
  for (const layer of layers) {
    if (layer.kind === 'group' || layer.kind === 'sound') continue
    const add = (key: string, label: string, type: string) => {
      const id = key + '_' + layer.id
      targets.push({
        id,
        owner: layer.id,
        key,
        group: layerLabel(layer),
        label,
        type,
        source: layer.scripts?.[key] ?? '',
        modules: [id],
      })
    }
    if (layer.kind === 'text') add('text', 'Text', 'String')
    if (layer.kind !== 'particle') {
      add('alpha', 'Opacity', 'Number')
      add('scale', 'Scale', 'Vec3')
      add('color', 'Color', 'Vec3 · RGB, 0–1')
    }
    if (layer.kind === 'image') {
      add('brightness', 'Brightness', 'Number')
      add('angles', 'Rotation', 'Vec3 · degrees')
    }
    add('visible', 'Shown', 'Boolean')
    add('origin', 'Position', 'Vec3 · Y increases upwards')
    if (layer.kind !== 'text') add('parallaxDepth', 'Parallax depth', 'Vec2')
    if (layer.kind !== 'image') continue
    for (const effect of layer.effects) {
      const definition = findMakerEffect(effect.effect)
      if (!definition) continue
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
          source: effect.scripts?.[key] ?? '',
          modules: property.passes.map(
            (index) => `effect_${effect.id}_${index}_${key}_${layer.id}`,
          ),
        })
      }
    }
  }
  return targets
}

/** Apply just the edited modules as one undo step. Empty source detaches a script. */
export function withScripts(
  document: MakerDocument,
  targets: ScriptTarget[],
  drafts: Record<string, string>,
): MakerDocument {
  function update<T extends MakerLayer | MakerEffectInstance>(owner: T): T {
    const edits = targets.filter(
      (target) => target.owner === owner.id && Object.hasOwn(drafts, target.id),
    )
    if (!edits.length) return owner
    const scripts = { ...owner.scripts }
    for (const { key, id } of edits) {
      if (drafts[id].trim()) scripts[key] = drafts[id]
      else delete scripts[key]
    }
    return { ...owner, scripts: Object.keys(scripts).length ? scripts : undefined }
  }
  return {
    ...document,
    layers: document.layers.map((layer) =>
      layer.kind === 'image'
        ? { ...update(layer), effects: layer.effects.map(update) }
        : update(layer),
    ),
  }
}
