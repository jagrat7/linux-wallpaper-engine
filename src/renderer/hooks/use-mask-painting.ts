import { createContext, useRef, useState } from 'react'
import {
  findMakerEffect,
  isMakerPropertyActive,
  type MakerDocument,
  type MakerLayer,
  type MakerPaint,
} from '@wallpaperx/contracts/maker'
import type { MakerChange } from '@/hooks/use-maker-editor'
import { setEffectValue, type LayerPart } from '@/lib/maker'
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
  const [slot, setSlot] = useState<{ effect: number; key: string } | null>(null)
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

  const picture = layer?.kind === 'image' ? layer : null
  const effect =
    slot?.effect === part ? picture?.effects.find(({ id }) => id === slot?.effect) : undefined
  const definition = effect && findMakerEffect(effect.effect, document.effects)
  const property =
    effect &&
    definition?.properties.find(
      (candidate) =>
        candidate.key === slot?.key && isMakerPropertyActive(effect, definition, candidate),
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
    if (!picture || !effect || !property || !paint) return
    strokes.current = strokes.current.then(async () => {
      const blob = await png
      const file = blob && new File([blob], `${effect.effect}_mask.png`, { type: blob.type })
      const texture = file && (await importTexture(file, paint))
      if (!accept(texture) || !texture) return
      change((current) => {
        // The effect as it is by now, or not at all once it is removed
        const now = current.layers
          .flatMap((candidate) => (candidate.kind === 'image' ? candidate.effects : []))
          .find(({ id }) => id === effect.id)
        // A stroke that changed nothing is the same mask, and no edit
        if (!now || now.values[property.key] === texture) return current
        return setEffectValue(current, picture.id, now, property, texture)
      })
    })
  }

  const pick = (amount: number) => {
    setBrush((current) => ({ ...current, amount }))
    setPicking(false)
  }

  const context: TextureTools = {
    importTexture,
    painting: property && paint ? { key: property.key, paint } : null,
    toggle: (key, kind) => {
      setPicking(false)
      // A dark grey picked for a mask would make a flow stand still, so each kind starts at full
      if (kind !== painted.current) setBrush((current) => ({ ...current, amount: 255 }))
      painted.current = kind
      setSlot(typeof part === 'number' && property?.key !== key ? { effect: part, key } : null)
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
    slot: effect && property ? `${effect.id}:${property.key}` : undefined,
    /** What the painter over the preview needs, while a mask is being painted. */
    painter:
      picture && effect && property && paint
        ? {
            paint,
            layer: picture,
            texture: String(effect.values[property.key] ?? ''),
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
