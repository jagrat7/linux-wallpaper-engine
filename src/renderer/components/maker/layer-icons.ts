import {
  Box,
  Spline,
  Folder,
  Image as ImageIcon,
  Layers,
  Lightbulb,
  Music,
  Sparkles,
  Square,
  Sun,
  Type,
  Video,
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
  light: Lightbulb,
  camera: Video,
  sprite: Sun,
  group: Folder,
  path: Spline,
  composition: Layers,
} as const satisfies Record<NewLayerKind, unknown>
