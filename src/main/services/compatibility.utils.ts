import {
  type CompatibilityStatus,
  BROKEN_PATTERNS,
  MINOR_PATTERNS,
  COMPAT_IGNORE_PATTERNS,
} from '@wallpaperx/contracts/compatibility'

/** What a host program's stderr says about the wallpaper: broken, minor problems, or perfect, with the lines that said so. */
export function parseStderrToStatus(
  stderr: string,
  processExitedEarly: boolean,
): { status: CompatibilityStatus; errors: string[] } {
  const errors: string[] = []
  const lines = stderr.split('\n').filter((l) => {
    const trimmed = l.trim()
    if (!trimmed) return false
    // Skip known harmless messages (e.g. Wayland GLFW warnings)
    if (COMPAT_IGNORE_PATTERNS.some((p) => p.test(trimmed))) return false
    return true
  })

  for (const line of lines) {
    if (BROKEN_PATTERNS.some((p) => p.test(line))) {
      errors.push(line.trim())
      return { status: 'broken', errors }
    }
  }

  if (processExitedEarly) {
    return {
      status: 'broken',
      errors: errors.length > 0 ? errors : ['Process exited unexpectedly'],
    }
  }

  for (const line of lines) {
    if (MINOR_PATTERNS.some((p) => p.test(line))) {
      errors.push(line.trim())
    }
  }

  if (errors.length > 0) {
    return { status: 'minor', errors }
  }

  return { status: 'perfect', errors: [] }
}
