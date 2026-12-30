import { createContext, useRef, useState } from 'react'
import {
  MAKER_PICTURE_MATERIAL,
  findMakerEffect,
  isMakerPropertyActive,
  type MakerDocument,
  type MakerEffectInstance,
  type MakerEffectProperty,
  type MakerLayer,
  type MakerPaint,
} from '@wallpaperx/contracts/maker'
import type { MakerChange } from '@/hooks/use-maker-editor'
import { canPaint, setEffectValue, setMaterialValue, type LayerPart } from '@/lib/maker'
import { BRUSH_MODES, type Brush } from '@/lib/mask-brush'
import { call, rpcCalls, useAtomCall } from '@/lib/rpc'

const readTextureCalls = rpcCalls(({ id, texture }: { id: string; texture: string }) =>
  call('maker.mutate', { kind: 'readTexture', id, texture }),
)

/** The brush as its settings show it. */
export interface BrushSettings extends Brush {
  /** Tints the picture where the mask lets the effect through. */
  showMask: boolean
}

/** What the controls of an effect's texture slots do beyond setting a value. */
interface TextureTools {
  /** Imports a picture into the project as a texture, returning its stem, or null when it fails. */
  importTexture: (file: File, target?: 'normal') => Promise<string | null>
  /** Whether the picked layer can be painted, or have a depth map made of it. */
  canPaint: boolean
  /** Works a depth map out from the picked picture and imports it, returning its stem. */
  makeDepthMap: () => Promise<string | null>
  /** The picked effect's texture slot being painted, and what is painted in it. */
  painting: { key: string; paint: MakerPaint } | null
  /** Starts painting a slot of the picked effect, or stops when it is being painted. */
  toggle: (key: string, kind: MakerPaint) => void
  brush: BrushSettings
  /** The largest brush: across half the canvas. */
  maxSize: number
  setBrush: (change: Partial<BrushSettings>) => void
  /** The next click picks the brush's amount up from the mask instead of painting. */
  picking: boolean
  togglePicking: () => void
}

export const TextureContext = createContext<TextureTools>({
  importTexture: async () => null,
  canPaint: false,
  makeDepthMap: async () => null,
  painting: null,
  toggle: () => undefined,
  brush: {
    mode: 'paint',
    amount: 255,
    color: '#ffffff',
    angle: 0,
    size: 40,
    opacity: 1,
    hardness: 0.5,
    showMask: true,
  },
  maxSize: 40,
  setBrush: () => undefined,
  picking: false,
  togglePicking: () => undefined,
})

/** What has a texture to paint: one of a picture's effects, or its own material. */
interface Painted {
  /** What its masks are named after. */
  name: string
  settings: Pick<MakerEffectInstance, 'values'>
  properties: readonly MakerEffectProperty[]
  set: (document: MakerDocument, property: MakerEffectProperty, value: string) => MakerDocument
}

function paintedOf(document: MakerDocument, layerId: number, part: LayerPart): Painted | undefined {
  const layer = document.layers.find(({ id }) => id === layerId)
  if (!layer || !canPaint(layer)) return undefined
  if (part === 'settings') {
    return {
      name: 'picture',
      settings: layer.material ?? { values: {} },
      properties: MAKER_PICTURE_MATERIAL,
      set: (current, property, value) => setMaterialValue(current, layerId, property, value),
    }
  }
  const effect = layer.effects.find(({ id }) => id === part)
  const definition = effect && findMakerEffect(effect.effect, document.effects)
  return (
    definition && {
      name: effect.effect,
      settings: effect,
      properties: definition.properties,
      set: (current, property, value) => setEffectValue(current, layerId, effect, property, value),
    }
  )
}

/**
 * Painting a texture of the effect whose settings show: which of its slots is being painted, the
 * brush, and saving strokes. Picking anything else stops it.
 */
export function useMaskPainting({
  projectId,
  document,
  layer,
  part,
  change,
  importTexture,
}: {
  projectId: string
  document: MakerDocument
  layer: MakerLayer | null
  /** The row picked under the layer: an effect's id. */
  part: LayerPart | null
  change: MakerChange
  importTexture: (file: File, target?: MakerPaint | 'normal') => Promise<string | null>
}) {
  const [slot, setSlot] = useState<{ part: LayerPart; key: string } | null>(null)
  const maxSize = Math.round(Math.max(document.width, document.height) / 2)
  const [settings, setBrush] = useState<BrushSettings>(() => ({
    mode: 'paint',
    amount: 255,
    color: '#ffffff',
    angle: 0,
    size: Math.round(maxSize / 8),
    opacity: 1,
    hardness: 0.5,
    showMask: true,
  }))
  const [picking, setPicking] = useState(false)
  // The kind the brush was last picked up for
  const painted = useRef<MakerPaint>('mask')
  const strokes = useRef(Promise.resolve())

  const picture = layer && canPaint(layer) ? layer : null
  const target =
    picture && slot && slot.part === part ? paintedOf(document, picture.id, part) : undefined
  const property = target?.properties.find(
    (candidate) =>
      candidate.key === slot?.key && isMakerPropertyActive(target.settings, target, candidate),
  )
  const paint = property?.control === 'texture' ? property.paint : undefined
  // A slot of another kind may not take the mode picked for the last one
  const brush =
    paint && !BRUSH_MODES[paint].includes(settings.mode)
      ? { ...settings, mode: 'paint' as const }
      : settings

  const read = useAtomCall(readTextureCalls)
  const readTexture = async (texture: string) => {
    const result = await read({ id: projectId, texture }).catch(() => null)
    return result?.success ? (result.image ?? null) : null
  }

  const saveStroke = (png: Promise<Blob | null>, accept: (texture: string | null) => boolean) => {
    if (!picture || !target || !property || !paint || !slot) return
    strokes.current = strokes.current.then(async () => {
      const blob = await png
      const file = blob && new File([blob], `${target.name}_mask.png`, { type: blob.type })
      const texture = file && (await importTexture(file, paint))
      if (!accept(texture) || !texture) return
      change((current) => {
        // As it is by now, or not at all once it is removed
        const now = paintedOf(current, picture.id, slot.part)
        // A stroke that changed nothing is the same mask, and no edit
        if (!now || now.settings.values[property.key] === texture) return current
        return now.set(current, property, texture)
      })
    })
  }

  const pick = (amount: number) => {
    setBrush((current) => ({ ...current, amount }))
    setPicking(false)
  }

  const makeDepthMap = async () => {
    const source = picture?.texture && (await readTexture(picture.texture))
    if (!source) throw new Error('Only a picture from a file can have a depth map worked out')
    const { pictureMap } = await import('@/lib/picture-maps/picture-maps')
    const map = await pictureMap(await (await fetch(source)).blob(), 'depth')
    return importTexture(
      new File([map], `${picture.texture}_depth.png`, { type: map.type }),
      'depth',
    )
  }

  const context: TextureTools = {
    importTexture,
    canPaint: picture !== null,
    makeDepthMap,
    painting: property && paint ? { key: property.key, paint } : null,
    toggle: (key, kind) => {
      setPicking(false)
      // A dark grey picked for a mask would make a flow stand still, so each kind starts at full
      if (kind !== painted.current) setBrush((current) => ({ ...current, amount: 255 }))
      painted.current = kind
      setSlot(part !== null && property?.key !== key ? { part, key } : null)
    },
    brush,
    maxSize,
    setBrush: (changes) =>
      setBrush((current) => {
        const next = { ...current, ...changes }
        return { ...next, size: Math.min(maxSize, Math.max(1, Math.round(next.size))) }
      }),
    picking,
    // Only a grey level can be picked up, and only to paint or smooth with
    togglePicking: () =>
      setPicking(!picking && brush.mode !== 'erase' && (paint === 'mask' || paint === 'depth')),
  }

  return {
    context,
    /** Names the slot being painted: a new one gets a painter of its own. */
    slot: target && property ? `${slot?.part}:${property.key}` : undefined,
    /** What the painter over the preview needs, while a mask is being painted. */
    painter:
      picture && target && property && paint
        ? {
            paint,
            layer: picture,
            texture: String(target.settings.values[property.key] ?? ''),
            brush,
            showMask: brush.showMask,
            onPick: picking ? pick : undefined,
            readTexture,
            saveStroke,
          }
        : null,
    stop: () => {
      setPicking(false)
      setSlot(null)
    },
    /** Ends once every stroke so far is in the document. */
    settled: () => strokes.current,
  }
}
