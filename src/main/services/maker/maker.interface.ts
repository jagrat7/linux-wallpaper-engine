import type {
  MakerAction,
  MakerRender,
  MakerResult,
  MakerSnapshot,
} from '@wallpaperx/contracts/maker'

// ── Maker service — scene projects built in this app ───────────────────────

export interface IMakerService {
  /** Where projects are written, whether previews can render, and every project the maker wrote. */
  snapshot(): Promise<MakerSnapshot>

  /** Create a project from a picture, save an edited one, show an edit in its preview, or delete one. */
  mutate(action: MakerAction): Promise<MakerResult>

  /**
   * One frame of a project as linux-wallpaperengine plays it. Drawn off screen where the
   * renderer takes `--headless`, else in a window of its own, never on a screen's background;
   * renders run one at a time. The frame also replaces the project's preview image.
   */
  render(id: string): Promise<MakerRender>
}
