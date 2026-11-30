import { beforeEach, describe, expect, it, vi, type Mock } from 'vite-plus/test'
import type { ScreenItem } from '../../../shared/contracts/wallpaper'
import type { StartResult } from '../renderers/renderer'

// ── A fake renderer: records every start and hands back controllable sessions ──

interface FakeSession {
  screens: string[]
  stop: Mock<() => Promise<void>>
  pause: Mock<() => Promise<boolean>>
  resume: Mock<() => Promise<boolean>>
  /** The backend dies by itself */
  die(): void
}

const { renderer, sessions, saved, store, emitted } = vi.hoisted(() => {
  const started: FakeSession[] = []
  // Results for the next starts, in order; a start with none queued succeeds
  const results: StartResult[] = []
  const contents: { value: Record<string, unknown> } = { value: {} }
  const events: string[] = []
  const fake = {
    kinds: ['wallpaper-engine'] as const,
    results,
    start: vi.fn(
      async (request: {
        screens: string[]
        item: ScreenItem
        onExit(screens: readonly string[]): void
      }): Promise<StartResult> => {
        const result = results.shift()
        if (result) return result
        const session: FakeSession = {
          screens: [...request.screens],
          stop: vi.fn(async () => undefined),
          pause: vi.fn(async () => true),
          resume: vi.fn(async () => true),
          die: () => request.onExit(request.screens),
        }
        started.push(session)
        return { ok: true, sessions: [session] }
      },
    ),
    clear: vi.fn(async () => undefined),
    shutdown: vi.fn(),
  }
  return {
    renderer: fake,
    sessions: started,
    saved: contents,
    emitted: events,
    store: {
      get: vi.fn((key: string) => contents.value[key]),
      set: vi.fn((key: string, value: unknown) => {
        contents.value[key] = value
      }),
    },
  }
})

vi.mock('../renderers/renderer', () => ({ RENDERERS: [renderer] }))
vi.mock('../store', () => ({ storeService: { activeWallpapers: store } }))
vi.mock('../invalidation', () => ({
  invalidationService: { emit: (key: string) => emitted.push(key) },
}))

const wallpaper = (backgroundId: string): ScreenItem => ({
  kind: 'wallpaper-engine',
  options: { backgroundId },
})
const itemOn = (screen: string, backgroundId: string): ScreenItem => ({
  kind: 'wallpaper-engine',
  options: { backgroundId, screen },
})
const playlist = (name: string, first = '/wp/p'): ScreenItem => ({
  ...wallpaper(first),
  playlist: name,
})

// Each test gets a fresh supervisor reading `stored` as the last run's saved screens
const loadSupervisor = async (stored: Record<string, unknown> = {}) => {
  saved.value = { ...stored }
  vi.resetModules()
  return (await import('./supervisor')).supervisorService
}

const live = (supervisor: { screens(): ReadonlyMap<string, { live: boolean }> }) =>
  [...supervisor.screens()].filter(([, state]) => state.live).map(([screen]) => screen)

beforeEach(() => {
  vi.clearAllMocks()
  sessions.length = 0
  renderer.results.length = 0
  emitted.length = 0
})

describe('show', () => {
  it('starts each placement as one start and saves the screens in the old shape', async () => {
    const supervisor = await loadSupervisor()

    const result = await supervisor.dispatch({
      kind: 'show',
      placements: [
        { screens: ['eDP-1', 'HDMI-1'], item: wallpaper('/wp/1') },
        { screens: ['DP-2'], item: playlist('Mix') },
      ],
    })

    expect(result).toEqual({ shown: ['eDP-1', 'HDMI-1', 'DP-2'], failed: [], pauseFailed: [] })
    expect(renderer.start).toHaveBeenCalledTimes(2)
    // Screens nothing was on are cleared with their new item, for a backend a crash left there
    expect(renderer.clear).toHaveBeenCalledWith({ screens: ['DP-2'], item: playlist('Mix') })
    expect(live(supervisor)).toEqual(['eDP-1', 'HDMI-1', 'DP-2'])
    expect(saved.value).toEqual({
      activeWallpapers: {
        'eDP-1': { backgroundId: '/wp/1', screen: 'eDP-1' },
        'HDMI-1': { backgroundId: '/wp/1', screen: 'HDMI-1' },
        'DP-2': { backgroundId: '/wp/p', screen: 'DP-2' },
      },
      activePlaylists: { 'DP-2': { name: 'Mix', screen: 'DP-2' } },
      activePlaylist: null,
      pausedScreens: [],
      screenGroups: {
        'eDP-1': ['eDP-1', 'HDMI-1'],
        'HDMI-1': ['eDP-1', 'HDMI-1'],
        'DP-2': ['DP-2'],
      },
    })
  })

  it('restarts the rest of a stopped session together, as one start, with its own item', async () => {
    const supervisor = await loadSupervisor()
    await supervisor.dispatch({
      kind: 'show',
      placements: [{ screens: ['eDP-1', 'HDMI-1', 'DP-2'], item: wallpaper('/wp/1') }],
    })
    const shared = sessions[0]
    renderer.clear.mockClear()

    await supervisor.dispatch({
      kind: 'show',
      placements: [{ screens: ['eDP-1'], item: wallpaper('/wp/2') }],
    })

    expect(shared.stop).toHaveBeenCalledOnce()
    expect(
      renderer.start.mock.calls.slice(1).map(([{ screens, item }]) => [screens, item]),
    ).toEqual([
      [
        ['HDMI-1', 'DP-2'],
        expect.objectContaining({ options: expect.objectContaining({ backgroundId: '/wp/1' }) }),
      ],
      [['eDP-1'], wallpaper('/wp/2')],
    ])
    expect(supervisor.screens().get('HDMI-1')?.item.options.backgroundId).toBe('/wp/1')
    expect(saved.value.screenGroups).toEqual({
      'eDP-1': ['eDP-1'],
      'HDMI-1': ['HDMI-1', 'DP-2'],
      'DP-2': ['HDMI-1', 'DP-2'],
    })
    // A live screen is never cleared by command line: the session's own stop freed it
    expect(renderer.clear).not.toHaveBeenCalled()
  })

  it('pauses a new session on a screen marked paused, unless the placement says to play', async () => {
    const supervisor = await loadSupervisor()
    await supervisor.dispatch({
      kind: 'show',
      placements: [{ screens: ['eDP-1'], item: wallpaper('/wp/1') }],
    })
    await supervisor.dispatch({ kind: 'pause' })

    await supervisor.dispatch({
      kind: 'show',
      placements: [{ screens: ['eDP-1'], item: wallpaper('/wp/1') }],
    })
    expect(sessions[1].pause).toHaveBeenCalledOnce()
    expect(supervisor.screens().get('eDP-1')?.paused).toBe(true)

    await supervisor.dispatch({
      kind: 'show',
      placements: [{ screens: ['eDP-1'], item: wallpaper('/wp/2'), paused: false }],
    })
    expect(sessions[2].pause).not.toHaveBeenCalled()
    expect(supervisor.screens().get('eDP-1')?.paused).toBe(false)
    expect(saved.value.pausedScreens).toEqual([])
  })

  it('reports a session that could not be paused again and marks it playing', async () => {
    const supervisor = await loadSupervisor({
      activeWallpapers: { 'eDP-1': { backgroundId: '/wp/1' } },
      pausedScreens: ['eDP-1'],
    })
    renderer.start.mockImplementationOnce(async ({ screens }) => {
      const session = { screens, stop: vi.fn(), pause: vi.fn(async () => false) }
      return { ok: true, sessions: [session] }
    })

    const result = await supervisor.dispatch({
      kind: 'show',
      placements: [{ screens: ['eDP-1'], item: wallpaper('/wp/1') }],
    })

    expect(result.pauseFailed).toEqual(['eDP-1'])
    expect(supervisor.screens().get('eDP-1')).toMatchObject({ paused: false, live: true })
  })

  it('forgets a screen whose start fails', async () => {
    const supervisor = await loadSupervisor()
    await supervisor.dispatch({
      kind: 'show',
      placements: [{ screens: ['eDP-1'], item: wallpaper('/wp/1') }],
    })
    renderer.results.push({ ok: false, reason: 'exited-early' })

    const result = await supervisor.dispatch({
      kind: 'show',
      placements: [{ screens: ['eDP-1'], item: wallpaper('/wp/2') }],
    })

    expect(result).toEqual({
      shown: [],
      failed: [{ screens: ['eDP-1'], reason: 'exited-early' }],
      pauseFailed: [],
    })
    expect(supervisor.screens().size).toBe(0)
    expect(saved.value.activeWallpapers).toEqual({})
  })

  it('keeps what a screen showed, saved and not live, when the backend is missing', async () => {
    const stored = {
      activeWallpapers: { 'eDP-1': { backgroundId: '/wp/1', screen: 'eDP-1' } },
      pausedScreens: ['eDP-1'],
    }
    const supervisor = await loadSupervisor(stored)
    renderer.results.push({ ok: false, reason: 'missing-backend', message: 'not installed' })

    const result = await supervisor.dispatch({
      kind: 'show',
      placements: [{ screens: ['eDP-1', 'HDMI-1'], item: wallpaper('/wp/2') }],
    })

    expect(result.failed).toEqual([
      { screens: ['eDP-1', 'HDMI-1'], reason: 'missing-backend', message: 'not installed' },
    ])
    // HDMI-1 showed nothing before, so it stays empty
    expect([...supervisor.screens()]).toEqual([
      [
        'eDP-1',
        {
          item: { kind: 'wallpaper-engine', options: { backgroundId: '/wp/1', screen: 'eDP-1' } },
          paused: true,
          live: false,
        },
      ],
    ])
    expect(saved.value.activeWallpapers).toEqual(stored.activeWallpapers)
    expect(saved.value.pausedScreens).toEqual(['eDP-1'])
  })

  it('with replace, stops, clears and forgets every screen that was not placed', async () => {
    const supervisor = await loadSupervisor({
      activeWallpapers: { 'DP-2': { backgroundId: '/wp/old' } },
    })
    await supervisor.dispatch({
      kind: 'show',
      placements: [{ screens: ['eDP-1', 'HDMI-1'], item: wallpaper('/wp/1') }],
    })
    const shared = sessions[0]

    await supervisor.dispatch({
      kind: 'show',
      replace: true,
      placements: [{ screens: ['eDP-1'], item: wallpaper('/wp/1') }],
    })

    expect(shared.stop).toHaveBeenCalledOnce()
    // HDMI-1 was not placed, so it is not restarted as the rest of eDP-1's session
    expect(renderer.start).toHaveBeenCalledTimes(2)
    expect(renderer.clear).toHaveBeenCalledWith({
      screens: ['DP-2'],
      item: wallpaper('/wp/old'),
    })
    expect([...supervisor.screens().keys()]).toEqual(['eDP-1'])
  })

  it('with replace, keeps the screens it cleared when a start finds the backend missing', async () => {
    const stored = { activeWallpapers: { 'eDP-1': { backgroundId: '/wp/1', screen: 'eDP-1' } } }
    const supervisor = await loadSupervisor(stored)
    renderer.results.push({ ok: false, reason: 'missing-backend' })

    // Window mode turned on: the saved screen moves into the window
    await supervisor.dispatch({
      kind: 'show',
      replace: true,
      placements: [{ screens: ['default'], item: wallpaper('/wp/1') }],
    })

    expect([...supervisor.screens()]).toEqual([
      ['eDP-1', { item: itemOn('eDP-1', '/wp/1'), paused: false, live: false }],
    ])
    expect(saved.value.activeWallpapers).toEqual(stored.activeWallpapers)
  })

  it('clears a screen that is not live with what it showed before starting it', async () => {
    const supervisor = await loadSupervisor({
      activeWallpapers: { 'eDP-1': { backgroundId: '/wp/1' } },
      activePlaylist: { name: 'Mix', screen: 'eDP-1' },
    })
    expect(supervisor.screens().get('eDP-1')).toEqual({
      item: playlist('Mix', '/wp/1'),
      paused: false,
      live: false,
    })

    await supervisor.dispatch({
      kind: 'show',
      placements: [{ screens: ['eDP-1'], item: playlist('Mix', '/wp/1') }],
    })

    expect(renderer.clear).toHaveBeenCalledWith({
      screens: ['eDP-1'],
      item: playlist('Mix', '/wp/1'),
    })
    expect(renderer.clear.mock.invocationCallOrder[0]).toBeLessThan(
      renderer.start.mock.invocationCallOrder[0],
    )
    expect(live(supervisor)).toEqual(['eDP-1'])
  })

  it('runs the function form of placements inside the queue, after the command before it', async () => {
    const supervisor = await loadSupervisor()
    const seen: string[][] = []

    const first = supervisor.dispatch({
      kind: 'show',
      placements: [{ screens: ['eDP-1'], item: wallpaper('/wp/1') }],
    })
    const second = supervisor.dispatch({
      kind: 'show',
      replace: true,
      placements: async (current) => {
        seen.push(live({ screens: () => current }))
        return [...current].map(([screen, { item }]) => ({ screens: [screen], item }))
      },
    })
    await Promise.all([first, second])

    expect(seen).toEqual([['eDP-1']])
    expect(sessions[0].stop).toHaveBeenCalledOnce()
    expect(live(supervisor)).toEqual(['eDP-1'])
  })
})

describe('stop', () => {
  it('forgets the screens, clears the ones not live and restarts the rest of their session', async () => {
    const supervisor = await loadSupervisor({
      activeWallpapers: { 'DP-2': { backgroundId: '/wp/old' } },
    })
    await supervisor.dispatch({
      kind: 'show',
      placements: [{ screens: ['eDP-1', 'HDMI-1'], item: wallpaper('/wp/1') }],
    })

    renderer.clear.mockClear()

    const result = await supervisor.dispatch({ kind: 'stop', screens: ['eDP-1', 'DP-2', 'gone'] })

    expect(result).toEqual({ stopped: ['eDP-1', 'DP-2'] })
    expect(sessions[0].stop).toHaveBeenCalledOnce()
    expect(renderer.clear).toHaveBeenCalledExactlyOnceWith({
      screens: ['DP-2'],
      item: wallpaper('/wp/old'),
    })
    expect(renderer.start.mock.lastCall?.[0].screens).toEqual(['HDMI-1'])
    expect([...supervisor.screens().keys()]).toEqual(['HDMI-1'])
    expect(live(supervisor)).toEqual(['HDMI-1'])
  })

  it('names a screen asked for twice once, as stopping the window in window mode does', async () => {
    const supervisor = await loadSupervisor()
    await supervisor.dispatch({
      kind: 'show',
      placements: [{ screens: ['default'], item: wallpaper('/wp/1') }],
    })

    expect(await supervisor.dispatch({ kind: 'stop', screens: ['default', 'default'] })).toEqual({
      stopped: ['default'],
    })
    expect(await supervisor.dispatch({ kind: 'pause', screens: ['gone', 'gone'] })).toEqual({
      changed: [],
      failed: [],
    })
  })

  it('stops every screen when none are named', async () => {
    const supervisor = await loadSupervisor()
    await supervisor.dispatch({
      kind: 'show',
      placements: [
        { screens: ['eDP-1'], item: wallpaper('/wp/1') },
        { screens: ['HDMI-1'], item: wallpaper('/wp/2') },
      ],
    })

    expect(await supervisor.dispatch({ kind: 'stop' })).toEqual({ stopped: ['eDP-1', 'HDMI-1'] })
    expect(sessions.every((session) => session.stop.mock.calls.length === 1)).toBe(true)
    expect(supervisor.screens().size).toBe(0)
    expect(saved.value.activeWallpapers).toEqual({})
  })
})

describe('pause and resume', () => {
  it('flips screens sharing a session together and fails screens that are not live', async () => {
    const supervisor = await loadSupervisor({
      activeWallpapers: { 'DP-2': { backgroundId: '/wp/old' } },
    })
    await supervisor.dispatch({
      kind: 'show',
      placements: [{ screens: ['eDP-1', 'HDMI-1'], item: wallpaper('/wp/1') }],
    })

    const paused = await supervisor.dispatch({ kind: 'pause', screens: ['eDP-1', 'DP-2'] })
    expect(paused).toEqual({ changed: ['eDP-1', 'HDMI-1'], failed: ['DP-2'] })
    expect(sessions[0].pause).toHaveBeenCalledOnce()
    expect(saved.value.pausedScreens).toEqual(['eDP-1', 'HDMI-1'])

    // Already paused: nothing to do
    expect(await supervisor.dispatch({ kind: 'pause', screens: ['HDMI-1'] })).toEqual({
      changed: [],
      failed: [],
    })

    const resumed = await supervisor.dispatch({ kind: 'resume', screens: ['HDMI-1'] })
    expect(resumed).toEqual({ changed: ['eDP-1', 'HDMI-1'], failed: [] })
    expect(sessions[0].resume).toHaveBeenCalledOnce()
  })

  it('fails the screens of a session that could not be reached', async () => {
    const supervisor = await loadSupervisor()
    await supervisor.dispatch({
      kind: 'show',
      placements: [{ screens: ['eDP-1'], item: wallpaper('/wp/1') }],
    })
    sessions[0].pause.mockResolvedValueOnce(false)

    expect(await supervisor.dispatch({ kind: 'pause' })).toEqual({
      changed: [],
      failed: ['eDP-1'],
    })
    expect(supervisor.screens().get('eDP-1')?.paused).toBe(false)
  })
})

describe('a backend that dies by itself', () => {
  it('forgets its screens and announces wallpaper.stopped', async () => {
    const supervisor = await loadSupervisor()
    await supervisor.dispatch({
      kind: 'show',
      placements: [
        { screens: ['eDP-1', 'HDMI-1'], item: wallpaper('/wp/1') },
        { screens: ['DP-2'], item: wallpaper('/wp/2') },
      ],
    })

    sessions[0].die()

    expect([...supervisor.screens().keys()]).toEqual(['DP-2'])
    expect(saved.value.activeWallpapers).toEqual({ 'DP-2': expect.anything() })
    expect(emitted).toEqual(['wallpaper.stopped'])
  })

  it('leaves screens a newer session took over', async () => {
    const supervisor = await loadSupervisor()
    await supervisor.dispatch({
      kind: 'show',
      placements: [{ screens: ['eDP-1', 'HDMI-1'], item: wallpaper('/wp/1') }],
    })
    await supervisor.dispatch({
      kind: 'show',
      placements: [{ screens: ['eDP-1', 'HDMI-1'], item: wallpaper('/wp/2') }],
    })

    sessions[0].die()

    expect(live(supervisor)).toEqual(['eDP-1', 'HDMI-1'])
    expect(emitted).toEqual([])
  })
})

describe('shutdown', () => {
  it('stops every renderer, rejects new commands and keeps the saved screens', async () => {
    const supervisor = await loadSupervisor()
    await supervisor.dispatch({
      kind: 'show',
      placements: [{ screens: ['eDP-1'], item: wallpaper('/wp/1') }],
    })
    const before = structuredClone(saved.value)

    supervisor.shutdown()
    sessions[0].die()

    expect(renderer.shutdown).toHaveBeenCalledOnce()
    await expect(supervisor.dispatch({ kind: 'stop' })).rejects.toThrow('The app is quitting')
    expect(saved.value).toEqual(before)
    expect(emitted).toEqual([])
  })

  it('never forgets a screen whose start the quit refused', async () => {
    const supervisor = await loadSupervisor({
      activeWallpapers: { 'eDP-1': { backgroundId: '/wp/1' } },
    })
    const gate = Promise.withResolvers<StartResult>()
    renderer.start.mockImplementationOnce(() => gate.promise)

    const restoring = supervisor.dispatch({
      kind: 'show',
      placements: [{ screens: ['eDP-1'], item: wallpaper('/wp/1') }],
    })
    const queued = supervisor.dispatch({ kind: 'stop' })
    await vi.waitFor(() => expect(renderer.start).toHaveBeenCalled())
    supervisor.shutdown()
    gate.resolve({ ok: false, reason: 'failed', message: 'The app is quitting' })

    expect((await restoring).failed).toHaveLength(1)
    await expect(queued).rejects.toThrow('The app is quitting')
    expect(supervisor.screens().has('eDP-1')).toBe(true)
    expect(store.set).not.toHaveBeenCalled()
  })
})
