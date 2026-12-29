import {
  makerLayerEffects,
  takesMakerEffects,
  type MakerDocument,
  type MakerLayer,
} from '@wallpaperx/contracts/maker'
import type { MakerSharedAnimation, MakerTiming } from '@wallpaperx/contracts/maker-animation'
import { endKeys } from './maker-paths'
import { animationFor, changeOwner, groupOf, type Channel, type Owner } from './maker-timeline'

/** A clock changes for everything that plays on it: one of an owner's animations and what is linked to it. */
function retime(owner: Owner, root: string, timing: MakerTiming, shared?: number): Owner {
  const animations = Object.fromEntries(
    Object.entries(owner.animations ?? {}).map(([key, settings]) => [
      key,
      key === root
        ? { ...settings, timing, shared }
        : settings.parent === root
          ? { ...settings, timing }
          : settings,
    ]),
  )
  const tracks = Object.fromEntries(
    Object.entries(owner.tracks ?? {}).flatMap(([field, keys]) => {
      if (groupOf({ animations }, field.split('.')[0]) !== root) return [[field, keys]]
      // A smooth loop comes back to its first key at the end, so no key can be there
      const kept = timing.wraploop
        ? keys.filter(({ frame }) => frame < timing.length)
        : endKeys(keys, timing.length)
      return kept.length ? [[field, kept]] : []
    }),
  )
  return { ...owner, tracks, animations }
}

const membersOf = (owner: Owner, id: number) =>
  Object.entries(owner.animations ?? {}).flatMap(([key, { shared }]) =>
    shared === id ? [key] : [],
  )

/** A sound has no keys, and those of a layer Create doesn't know can't be changed. */
const isKeyed = (layer: MakerLayer): layer is Exclude<MakerLayer, { kind: 'sound' | 'kept' }> =>
  layer.kind !== 'sound' && layer.kind !== 'kept'

const ownersOf = ({ layers }: MakerDocument): Owner[] =>
  layers.flatMap((layer) => [...(isKeyed(layer) ? [layer] : []), ...makerLayerEffects(layer)])

/** Drops the shared animations nothing plays on any more. */
function prune(document: MakerDocument): MakerDocument {
  const owners = ownersOf(document)
  const sharedAnimations = document.sharedAnimations?.filter(({ id }) =>
    owners.some((owner) => membersOf(owner, id).length),
  )
  return {
    ...document,
    sharedAnimations: sharedAnimations?.length ? sharedAnimations : undefined,
  }
}

/** The last frame any property on a shared animation has a key at. */
export const lastSharedKey = (document: MakerDocument, id: number) =>
  Math.max(
    0,
    ...ownersOf(document).flatMap((owner) =>
      Object.entries(owner.tracks ?? {}).flatMap(([field, keys]) =>
        owner.animations?.[groupOf(owner, field.split('.')[0])]?.shared === id
          ? [keys.at(-1)?.frame ?? 0]
          : [],
      ),
    ),
  )

/** Changes a shared animation, and with it every property that plays on it. */
export function changeShared(
  document: MakerDocument,
  id: number,
  change: Partial<Omit<MakerSharedAnimation, 'id'>>,
): MakerDocument {
  const { timing } = change
  const apply = <T extends Owner>(owner: T): T =>
    timing
      ? membersOf(owner, id).reduce<T>(
          (current, key) => ({ ...current, ...retime(current, key, timing, id) }),
          owner,
        )
      : owner
  return {
    ...document,
    sharedAnimations: document.sharedAnimations?.map((item) =>
      item.id === id ? { ...item, ...change } : item,
    ),
    layers: document.layers.map((layer) => {
      const own = isKeyed(layer) ? apply(layer) : layer
      return takesMakerEffects(own) && own.effects
        ? { ...own, effects: own.effects.map(apply) }
        : own
    }),
  }
}

/** Gives every member of a shared animation the timing that an edit of one layer left on it. */
export function syncShared(document: MakerDocument, layerId: number): MakerDocument {
  const layer = document.layers.find(({ id }) => id === layerId)
  if (!layer || !isKeyed(layer)) return document
  return Object.values(layer.animations ?? {}).reduce((current, { shared, timing }) => {
    const known = current.sharedAnimations?.find(({ id }) => id === shared)?.timing
    return shared === undefined || known === undefined || known === timing
      ? current
      : changeShared(current, shared, { timing })
  }, document)
}

/**
 * Puts a property, and what is linked to it, on a shared animation: one that exists, a new one that starts
 * with the property's own timing, or none, which leaves it a clock of its own.
 */
export function shareAnimation(
  document: MakerDocument,
  layerId: number,
  channel: Channel,
  shared: number | 'new' | undefined,
): MakerDocument {
  const settings = animationFor(document, channel, false)
  const existing = document.sharedAnimations ?? []
  const added =
    shared === 'new'
      ? {
          // An opened wallpaper can have some of its own, which its other layers play on
          id: Math.max(document.source?.lastId ?? 0, ...existing.map(({ id }) => id)) + 1,
          name: `Shared ${existing.length + 1}`,
          timing: settings.timing,
        }
      : undefined
  const target = added ?? existing.find(({ id }) => id === shared)
  if (shared !== undefined && !target) return document
  const next = changeOwner(document, layerId, channel, (owner) =>
    retime(
      {
        ...owner,
        animations: {
          ...owner.animations,
          [channel.property]: { ...settings, parent: undefined },
        },
      },
      channel.property,
      target?.timing ?? settings.timing,
      target?.id,
    ),
  )
  return prune({ ...next, ...(added && { sharedAnimations: [...existing, added] }) })
}
