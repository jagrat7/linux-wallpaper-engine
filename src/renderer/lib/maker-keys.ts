import type { MakerDocument } from '@wallpaperx/contracts/maker'
import type { MakerKey } from '@wallpaperx/contracts/maker-animation'
import { animationFor, changeOwner, channels, editKeys, type Channel } from './maker-timeline'

// Editing keys of several channels of a layer at once, for the timeline's sheet

/** Frames of the picked keys by channel id. */
export type PickedKeys = Readonly<Record<string, readonly number[]>>

export const isPicked = (picked: PickedKeys, id: string, frame: number) =>
  picked[id]?.includes(frame) ?? false

/** Adds a key to the picked ones, or takes it out again. */
export function togglePicked(picked: PickedKeys, id: string, frame: number): PickedKeys {
  const frames = picked[id] ?? []
  return {
    ...picked,
    [id]: frames.includes(frame) ? frames.filter((other) => other !== frame) : [...frames, frame],
  }
}

export const pickedCount = (picked: PickedKeys) =>
  Object.values(picked).reduce((count, frames) => count + frames.length, 0)

const lastFrame = (document: MakerDocument, channel: Channel) => {
  const { length, wraploop } = animationFor(document, channel, false).timing
  return length - Number(!!wraploop)
}

/**
 * How far the picked keys can go together towards `by`: none leaves its animation, and none lands on a
 * key that stays.
 */
export function allowedShift(
  document: MakerDocument,
  rows: readonly Channel[],
  picked: PickedKeys,
  by: number,
) {
  const fits = (shift: number) =>
    rows.every((channel) => {
      const frames = picked[channel.id] ?? []
      if (!frames.length) return true
      const last = lastFrame(document, channel)
      const staying = new Set(
        channel.keys.flatMap(({ frame }) => (frames.includes(frame) ? [] : [frame])),
      )
      return frames.every((frame) => {
        const to = frame + shift
        return to >= 0 && to <= last && !staying.has(to)
      })
    })
  for (let shift = Math.round(by); shift; shift -= Math.sign(shift)) if (fits(shift)) return shift
  return 0
}

/** Changes every picked key of a layer. */
export function changePicked(
  document: MakerDocument,
  layerId: number,
  picked: PickedKeys,
  change: (key: MakerKey) => MakerKey,
): MakerDocument {
  const layer = document.layers.find(({ id }) => id === layerId) ?? null
  return channels(layer, true).reduce((current, channel) => {
    const frames = picked[channel.id]
    if (!frames?.length || channel.bound) return current
    return changeOwner(current, layerId, channel, (owner) => ({
      ...owner,
      tracks: {
        ...owner.tracks,
        [channel.field]: (owner.tracks?.[channel.field] ?? [])
          .map((key) => (frames.includes(key.frame) ? change(key) : key))
          .toSorted((a, b) => a.frame - b.frame),
      },
    }))
  }, document)
}

export const movePicked = (
  document: MakerDocument,
  layerId: number,
  picked: PickedKeys,
  by: number,
): MakerDocument =>
  changePicked(document, layerId, picked, (key) => ({ ...key, frame: key.frame + by }))

export const shiftPicked = (picked: PickedKeys, by: number): PickedKeys =>
  Object.fromEntries(
    Object.entries(picked).map(([id, frames]) => [id, frames.map((frame) => frame + by)]),
  )

export function removePicked(
  document: MakerDocument,
  layerId: number,
  picked: PickedKeys,
): MakerDocument {
  const refs = Object.entries(picked).flatMap(([id, frames]) =>
    frames.map((frame) => ({ id, frame })),
  )
  return refs.reduce((current, { id, frame }) => {
    // Read again each time, as a clock's last key takes its settings with it
    const layer = current.layers.find((candidate) => candidate.id === layerId) ?? null
    const channel = channels(layer, true).find((candidate) => candidate.id === id)
    return channel && !channel.bound ? editKeys(current, layerId, channel, frame) : current
  }, document)
}
