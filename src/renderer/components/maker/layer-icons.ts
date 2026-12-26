import {
  Box,
  Folder,
  Image as ImageIcon,
  Layers,
  Music,
  Sparkles,
  Square,
  Type,
} from 'lucide-react'
import type { NewLayerKind } from '@/lib/maker'

/** The icon the editor shows for each kind of layer. */
export const LAYER_ICONS = {
  image: ImageIcon,
  model: Box,
  solid: Square,
  text: Type,
  particle: Sparkles,
  sound: Music,
  group: Folder,
  composition: Layers,
} as const satisfies Record<NewLayerKind, unknown>
