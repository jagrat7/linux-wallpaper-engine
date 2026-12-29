import {
  MAKER_FONTS,
  makerBindingName,
  type MakerBinding,
  type MakerDocument,
  type MakerLayer,
  type MakerTextureSource,
} from '@wallpaperx/contracts/maker'
import { addSolidLayer, changeEffect, changeLayer, freeName, pruneProperties } from './maker'

// Fonts, videos, sounds and what a picture shows in place of its own file.

/** Where a picked file is on disk. The service copies it from there, whatever its size. */
export function filePath(file: File): string {
  const path = window.electronRpc?.filePath(file)
  if (!path) throw new Error('This file can only be added in the app window')
  return path
}

/** A picked video's place on disk and its size in pixels; rejects with a message to show. */
export async function pickVideo(
  file: File,
): Promise<{ path: string; width: number; height: number }> {
  if (!/\.mp4$/i.test(file.name)) throw new Error('Pick an MP4 video')
  const path = filePath(file)
  const video = document.createElement('video')
  const src = URL.createObjectURL(file)
  try {
    await new Promise<void>((resolve, reject) => {
      video.addEventListener('loadedmetadata', () => resolve())
      video.addEventListener('error', () => reject(new Error('This video could not be read')))
      video.preload = 'metadata'
      video.src = src
    })
    const { videoWidth: width, videoHeight: height } = video
    if (!width || !height) throw new Error('This file has no picture in it')
    return { path, width, height }
  } finally {
    video.removeAttribute('src')
    URL.revokeObjectURL(src)
  }
}

const fontLabel = (font: string) =>
  font
    .replace(/^.*\//, '')
    .replace(/\.[^.]*$/, '')
    .replace(/[_-]+/g, ' ')

/** The fonts a caption can have: Wallpaper Engine's, and those imported into the project. */
export function fontOptions(document: MakerDocument, current: string) {
  const known = new Set<string>(MAKER_FONTS.map(({ value }) => value))
  const imported = new Set([...(document.fonts ?? []), current])
  return [
    ...MAKER_FONTS,
    ...[...imported]
      .filter((font) => !known.has(font))
      .map((value) => ({ label: fontLabel(value), value })),
  ]
}

/** Gives a caption a font just imported, which the project's other captions can then have too. */
export function importFont(document: MakerDocument, layerId: number, font: string): MakerDocument {
  const next = changeLayer(document, layerId, (layer) =>
    layer.kind === 'text' ? { ...layer, font } : layer,
  )
  return { ...next, fonts: [...new Set([...(document.fonts ?? []), font])] }
}

export type SoundLayer = Extract<MakerLayer, { kind: 'sound' }>

/** Every file a sound layer picks from. */
export const soundFiles = (layer: SoundLayer): string[] => [layer.sound, ...(layer.more ?? [])]

/** A sound layer with these files; the last one stays when none is left. */
export function withSoundFiles(layer: SoundLayer, files: string[]): SoundLayer {
  const [sound = layer.sound, ...more] = files
  return { ...layer, sound, more: more.length > 0 ? more : undefined }
}

export const SOUND_MODES = [
  { label: 'Loop', value: 'loop' },
  { label: 'Random', value: 'random' },
  { label: 'Once', value: 'single' },
] as const
export type SoundMode = (typeof SOUND_MODES)[number]['value']

export const soundMode = (layer: SoundLayer): SoundMode =>
  layer.pause ? 'random' : layer.loop ? 'loop' : 'single'

/** The pauses Wallpaper Engine starts random mode with, in seconds. */
const DEFAULT_PAUSE: [number, number] = [1, 5]

export const withSoundMode = (layer: SoundLayer, mode: SoundMode): SoundLayer => ({
  ...layer,
  loop: mode === 'loop',
  pause: mode === 'random' ? (layer.pause ?? DEFAULT_PAUSE) : undefined,
})

// ── What a picture shows ───────────────────────────────────────────────────

/** A picture, a solid color or an effect's texture slot, by its key. */
export interface TextureSlot {
  layerId: number
  effect?: { id: number; key: string }
}

export const ALBUM_COVERS = [
  { label: 'Album cover', name: '$mediaThumbnail' },
  { label: 'Previous album cover', name: '$mediaPreviousThumbnail' },
] as const

const NEW_PICTURE = 'new'

/** What a slot can show in place of its own picture, by the value its menu gives it. */
export const sourceOptions = (document: MakerDocument) => [
  ...ALBUM_COVERS.map(({ label, name }) => ({ label, value: name })),
  ...document.properties.flatMap(({ name, type, text }) =>
    type === 'scenetexture'
      ? [{ label: `Setting: ${text}`, value: name }]
      : type === 'usershortcut'
        ? [{ label: `Icon of ${text}`, value: name }]
        : [],
  ),
  { label: 'New picture setting', value: NEW_PICTURE },
]

const bindSlot = (
  document: MakerDocument,
  { layerId, effect }: TextureSlot,
  binding: MakerTextureSource | undefined,
): MakerDocument => {
  const bind = <T extends { bindings?: Record<string, MakerBinding> }>(
    owner: T,
    key: string,
  ): T => {
    const { [key]: _was, ...bindings } = owner.bindings ?? {}
    return { ...owner, bindings: binding ? { ...bindings, [key]: binding } : bindings }
  }
  return effect
    ? changeEffect(document, layerId, effect.id, (instance) => bind(instance, effect.key))
    : changeLayer(document, layerId, (layer) => bind(layer, 'texture'))
}

/**
 * Has a slot show the album cover, or what a user picks in the wallpaper's settings, by one of
 * `sourceOptions`' values; without one it shows its own picture again.
 */
export function setTextureSource(
  document: MakerDocument,
  slot: TextureSlot,
  value: string | undefined,
): MakerDocument {
  if (value === undefined) return pruneProperties(bindSlot(document, slot, undefined))
  const cover = ALBUM_COVERS.find(({ name }) => name === value)
  if (cover) return pruneProperties(bindSlot(document, slot, { name: cover.name, type: 'system' }))
  if (value !== NEW_PICTURE) {
    const property = document.properties.find(({ name }) => name === value)
    if (!property) return document
    const source =
      property.type === 'usershortcut' ? ({ name: value, type: 'usershortcut' } as const) : value
    return pruneProperties(bindSlot(document, slot, source))
  }
  const name = freeName(document, 'picture')
  const layer = document.layers.find(({ id }) => id === slot.layerId)
  const next = bindSlot(document, slot, name)
  return pruneProperties({
    ...next,
    properties: [
      ...next.properties,
      { name, text: layer?.name || 'Picture', type: 'scenetexture', value: '' },
    ],
  })
}

/** The value of `sourceOptions` a binding stands for. */
export const sourceValue = (binding: MakerBinding | undefined): string | undefined =>
  binding && makerBindingName(binding)

/** A square that shows the cover of the music playing, and is plain white without any. */
export function addAlbumCover(document: MakerDocument): MakerDocument {
  const next = addSolidLayer(document)
  const added = next.layers.at(-1)
  if (!added) return next
  return setTextureSource(
    changeLayer(next, added.id, (layer) => ({ ...layer, name: 'Album cover' })),
    { layerId: added.id },
    ALBUM_COVERS[0].name,
  )
}
