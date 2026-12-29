import { createContext } from 'react'
import type { MakerParticleSystem } from '@wallpaperx/contracts/maker-particles'

/** Reads a shipped preset as a system the editor can change; null when it cannot be read. */
export const ParticlePresetContext = createContext<
  (preset: string) => Promise<MakerParticleSystem | null>
>(async () => null)

/** Changes the particle system being edited. */
export type EditSystem = (
  edit: (system: MakerParticleSystem) => MakerParticleSystem,
  /** Quick edits to the same thing are one undo step. */
  group?: string,
) => void
