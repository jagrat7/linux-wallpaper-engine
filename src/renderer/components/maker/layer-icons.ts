import { Image as ImageIcon, Sparkles, Type } from 'lucide-react'
import type { MakerLayerKind } from '@wallpaperx/contracts/maker'

/** The icon the editor shows for each kind of layer. */
export const LAYER_ICONS = {
  image: ImageIcon,
  text: Type,
  particle: Sparkles,
} as const satisfies Record<MakerLayerKind, unknown>
