import fc from 'fast-check'

// Shared fast-check settings and arbitraries for the property tests.

// FAST_CHECK_SCALE, a positive number, 1 when unset
const scale = () => {
  const value = Number(process.env.FAST_CHECK_SCALE ?? 1)
  return Number.isFinite(value) && value > 0 ? value : 1
}

/**
 * fast-check parameters with `runs` scaled by FAST_CHECK_SCALE (default 1), so
 * `bun run test` stays fast and a deeper run is one variable away. FAST_CHECK_SEED
 * and FAST_CHECK_PATH replay a counterexample fast-check printed.
 */
export const params = <T>(runs: number, extra: fc.Parameters<T> = {}): fc.Parameters<T> => {
  const seed = process.env.FAST_CHECK_SEED
  return {
    numRuns: Math.max(1, Math.round(runs * scale())),
    ...(seed !== undefined && { seed: Number(seed), path: process.env.FAST_CHECK_PATH }),
    ...extra,
  }
}

/** A test timeout of `ms`, scaled with FAST_CHECK_SCALE like the number of runs. */
export const timeout = (ms: number): number => Math.round(ms * Math.max(1, scale()))

/** A Workshop item id, as Steam gives them. */
export const workshopId = fc.bigInt({ min: 100_000_000n, max: 9_999_999_999n }).map(String)

/** Text a user or a Workshop author could write, unicode and quotes included. */
export const anyTitle = fc.string({ unit: 'grapheme', minLength: 1, maxLength: 24 })

/** Overrides a user can save on one wallpaper. */
export const wallpaperOverrides = fc.record(
  {
    volume: fc.integer({ min: 0, max: 100 }),
    audioProcessing: fc.boolean(),
    scaling: fc.constantFrom('default', 'fill', 'fit', 'stretch'),
    disableMouse: fc.boolean(),
    disableParallax: fc.boolean(),
    disableParticles: fc.boolean(),
    customProperties: fc.dictionary(
      fc.stringMatching(/^[a-z][a-z0-9_]{0,11}$/),
      fc.stringMatching(/^[\w.]{1,8}$/),
      { maxKeys: 3 },
    ),
  },
  { requiredKeys: [] },
)

/** A six-digit hex color, lower case, without `#`. */
export const hex6 = fc
  .tuple(fc.nat(255), fc.nat(255), fc.nat(255))
  .map((channels) => channels.map((channel) => channel.toString(16).padStart(2, '0')).join(''))
