import { DEV_MEDIA_PATH } from '@wallpaperx/contracts/development'

export const isElectronRenderer = () => Boolean(Reflect.get(globalThis, 'electronRpc'))

/**
 * A URL the page can load a local file or remote URL from. `version` changes the URL of a local
 * file rewritten in place, such as a project's preview, so the page loads it again.
 */
export function mediaUrl(value: string | undefined | null, version?: number): string {
  if (!value) return ''
  if (/^https?:\/\//i.test(value)) return value
  const filePath = value.startsWith('local-file://')
    ? decodeURIComponent(value.slice('local-file://'.length))
    : value
  const suffix = version === undefined ? '' : `v=${Math.round(version)}`
  return isElectronRenderer()
    ? `local-file://${encodeURI(filePath).replaceAll('#', '%23').replaceAll('?', '%3F')}${suffix && `?${suffix}`}`
    : `${DEV_MEDIA_PATH}?path=${encodeURIComponent(filePath)}${suffix && `&${suffix}`}`
}
