import { Folder, Image as ImageIcon, Music, Sparkles, Square, Type } from 'lucide-react'
import type { MakerLayerKind } from '@wallpaperx/contracts/maker'

/** The icon the editor shows for each kind of layer. */
export const LAYER_ICONS = {
  image: ImageIcon,
  solid: Square,
  text: Type,
  particle: Sparkles,
  sound: Music,
  group: Folder,
} as const satisfies Record<MakerLayerKind, unknown>
