import {
  Box,
  Spline,
  Folder,
  Image as ImageIcon,
  Layers,
  Lightbulb,
  MonitorCog,
  Music,
  Package,
  Scan,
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
  video: Video,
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
  kept: Package,
  screen: MonitorCog,
  canvas: Scan,
} as const satisfies Record<NewLayerKind, unknown>
