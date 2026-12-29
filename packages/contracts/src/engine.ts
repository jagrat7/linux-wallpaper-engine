/**
 * Lovely, the program that draws every wallpaper. It ships inside the app; `engine.json`
 * at the repository root says which release. See docs/adr/0020-lovely-ships-with-the-app.md.
 */
export const ENGINE = {
  command: 'lovely',
  /** What `command` was called up to 1.5.0, for a process an earlier version of the app left running. */
  formerCommand: 'linux-wallpaperengine',
  label: 'Lovely',
} as const
