import type { PlaylistDraft, PlaylistWhen } from '@wallpaperx/contracts/playlist'
import type { SystemTheme } from '@wallpaperx/contracts/theme'

/** Whether `theme` is one of the themes `when` names; left out, it names every one. */
export const matchesTheme = (
  when: PlaylistWhen | undefined,
  theme: Pick<SystemTheme, 'scheme' | 'name'>,
): boolean =>
  (when?.scheme === undefined || when.scheme === theme.scheme) &&
  (when?.themes === undefined || (theme.name !== null && when.themes.includes(theme.name)))

/** Whether what a playlist plays changes with the desktop's theme. */
export const followsTheme = ({
  items,
  dayNight,
}: Pick<PlaylistDraft, 'items' | 'dayNight'>): boolean =>
  dayNight?.source === 'theme' ||
  [...items, ...(dayNight?.items ?? [])].some(
    (item) => item.kind === 'theme' || item.when !== undefined,
  )
