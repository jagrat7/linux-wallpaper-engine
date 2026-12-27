import { useMemo, useRef, useState } from 'react'
import { Schema } from 'effect'
import { PuppetSource } from '@wallpaperx/contracts/puppet'
import { compilePuppet } from '@wallpaperx/puppet/compile'
import type { PuppetPicture } from '@wallpaperx/puppet/mesh'
import type { PuppetEdit } from '@/lib/puppet-edit'

const encode = Schema.encodeSync(PuppetSource)
export const writeSource = (source: PuppetSource) => JSON.stringify(encode(source))

/** A puppet's picture, ready to draw and to make a mesh from. */
export type EditedPicture = PuppetPicture & { image: HTMLImageElement; stem: string }

export async function loadPicture(source: string, stem: string): Promise<EditedPicture> {
  const image = new Image()
  image.src = source
  await image.decode()
  const [width, height] = [image.naturalWidth, image.naturalHeight]
  const canvas = Object.assign(document.createElement('canvas'), { width, height })
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('The picture could not be read')
  context.drawImage(image, 0, 0)
  const { data } = context.getImageData(0, 0, width, height)
  const alpha = new Uint8Array(width * height)
  for (let pixel = 0; pixel < alpha.length; pixel++) alpha[pixel] = data[pixel * 4 + 3]
  return { image, stem, width, height, alpha }
}

const UNDO_LIMIT = 100

/**
 * The puppet being edited, apart from the project until it is saved, with an undo history of its
 * own. Edits with the same `group` in a row are one step, such as a drag or a stroke.
 */
export function usePuppetEditor(initial: PuppetSource, size: readonly [number, number]) {
  const [{ past, source, future }, setHistory] = useState<{
    past: PuppetSource[]
    source: PuppetSource
    future: PuppetSource[]
  }>({ past: [], source: initial, future: [] })
  const group = useRef<string | undefined>(undefined)
  // An edit that cannot be compiled is never taken, so what is here always can be
  const { model, sources } = useMemo(() => compilePuppet(source, { size }), [source, size])

  const edit = (change: PuppetEdit, together?: string) => {
    const joins = together !== undefined && together === group.current
    group.current = together
    setHistory((history) => {
      const next = change(history.source)
      if (next === history.source) return history
      try {
        compilePuppet({ ...next, animations: [] }, { size })
      } catch {
        return history
      }
      return {
        past: joins ? history.past : [...history.past, history.source].slice(-UNDO_LIMIT),
        source: next,
        future: [],
      }
    })
  }
  const travel = (back: boolean) => {
    group.current = undefined
    setHistory((history) => {
      const [from, to] = back ? [history.past, history.future] : [history.future, history.past]
      const target = from.at(-1)
      if (!target) return history
      const [left, right] = [from.slice(0, -1), [...to, history.source]]
      return { source: target, past: back ? left : right, future: back ? right : left }
    })
  }
  return {
    source,
    /** What it compiles to, and the source's vertex each of the mesh's is. */
    model,
    sources,
    edit,
    /** Ends a group, so the next edit is a step of its own. */
    settle: () => {
      group.current = undefined
    },
    changed: past.length > 0,
    undo: past.length > 0 ? () => travel(true) : undefined,
    redo: future.length > 0 ? () => travel(false) : undefined,
  }
}
export type PuppetEditing = ReturnType<typeof usePuppetEditor>
