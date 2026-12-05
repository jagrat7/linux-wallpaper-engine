import type { MakerDocument, MakerProject } from '../../../shared/constants/maker'

// ── Snapshot ───────────────────────────────────────────────────────────────

export interface MakerSnapshot {
  /** The folder new projects are written to. */
  root: string
  /** Whether `root` is the Wallpaper Engine editor's own project folder. */
  sharedWithEditor: boolean
  /** Wallpaper Engine's assets directory; effects, particles and previews need it. */
  assetsDir: string | null
  /** Whether linux-wallpaperengine is installed, so previews can render. */
  canRender: boolean
  projects: MakerProject[]
}

// ── Mutation ───────────────────────────────────────────────────────────────

/** A picked PNG or JPEG file: its name, and its bytes base64 encoded. */
export interface MakerImageInput {
  name: string
  data: string
}

export type MakerAction =
  /** A new project with one image layer the size of the picture */
  | { kind: 'create'; title: string; image: MakerImageInput }
  /** Another picture as a new image layer on top of an existing project */
  | { kind: 'addImage'; id: string; image: MakerImageInput }
  /** Regenerate a project's files from an edited document */
  | { kind: 'save'; id: string; document: MakerDocument }
  /** Remove a project folder the maker wrote */
  | { kind: 'delete'; id: string }

export type MakerResult =
  /** The project as it is on disk now; absent after a delete */
  { success: true; project?: MakerProject } | { success: false; error: string }

// ── Render ─────────────────────────────────────────────────────────────────

export type MakerRender =
  /** One frame as a PNG data URL */
  { success: true; image: string } | { success: false; error: string }
