import { RuleTester } from 'vite-plus/lint/plugins-dev'
import { describe, expect, it } from 'vite-plus/test'
import serviceFileShape, { serviceFileName } from './service-file-shape.mjs'

RuleTester.describe = describe
RuleTester.it = it

const tester = new RuleTester({ languageOptions: { parserOptions: { lang: 'ts' } } })

const services = '/repo/src/main/services'
const settings = `${services}/settings.ts`
const steam = `${services}/remotes/steam/steam.ts`

describe('serviceFileName', () => {
  it.each([
    ['settings.ts', 'settings'],
    ['playlists/playlist.ts', 'playlist'],
    ['providers/provider.ts', 'provider'],
    ['database/database.ts', 'database'],
    ['remotes/steam/steam.ts', 'steam'],
    ['renderers/wallpaper-engine/wallpaper-engine.ts', 'wallpaper-engine'],
    ['system-theme/system-theme.ts', 'system-theme'],
  ])('treats %s as a public file', (file, name) => {
    expect(serviceFileName(`${services}/${file}`)).toBe(name)
  })

  it.each([
    'settings.test.ts',
    'compatibility.sql.ts',
    'remotes/remote.utils.ts',
    'remotes/remote.interface.ts',
    'renderers/renderer.types.ts',
    'database/database.migrations.ts',
    'playlists/playlist-runner.ts',
    'system-theme/providers/hyprland.ts',
    'system-theme/providers/index.ts',
    'remotes/steam/steam.utils.ts',
  ])('skips %s', (file) => {
    expect(serviceFileName(`${services}/${file}`)).toBeNull()
  })

  it('skips files outside the services folder', () => {
    expect(serviceFileName('/repo/src/main/rpc/routes/settings.ts')).toBeNull()
    expect(serviceFileName('/repo/src/main/utils/tray.ts')).toBeNull()
  })
})

tester.run('service-file-shape', serviceFileShape, {
  valid: [
    { filename: settings, code: 'export const settingsService = {}' },
    {
      filename: settings,
      code: 'import type { Options } from "./settings.types"; export const settingsService = { get: (o: Options) => o } satisfies object',
    },
    {
      filename: settings,
      code: 'import { type A } from "./x"; const settingsService = { get: (a: A) => a }; export { settingsService }',
    },
    {
      filename: `${services}/remotes/remote.ts`,
      code: [
        'import type { IRemote, IRemoteService } from "./remote.interface"',
        'import { steamRemote } from "./steam/steam"',
        'export const remoteService = {',
        '  remotes: [steamRemote],',
        '  remoteFor(id: string): IRemote | undefined { return remoteService.remotes.find((r) => r.id === id) },',
        '} satisfies IRemoteService',
      ].join('\n'),
    },
    {
      filename: `${services}/providers/provider.ts`,
      code: 'export class ProviderService { private reconciling = null } export const providerService = new ProviderService()',
    },
    { filename: steam, code: 'export class SteamRemote { private client = null }' },
    {
      filename: settings,
      code: [
        'import { Context, Effect, Layer } from "effect"',
        'export class SettingsService extends Context.Service<SettingsService, { get(): number }>()("wallpaperx/SettingsService") {',
        '  static readonly layer = Layer.effect(SettingsService, Effect.sync(() => SettingsService.of({ get: () => 1 })))',
        '}',
      ].join('\n'),
    },
    {
      filename: steam,
      code: 'class SupervisorService { static getInstance() { return new SupervisorService() } } export const supervisorService = SupervisorService.getInstance()',
    },
    {
      filename: steam,
      code: 'class WallpaperEngineRenderer {} export const wallpaperEngine = new WallpaperEngineRenderer() as unknown as object',
    },
    {
      filename: `${services}/settings.utils.ts`,
      code: 'export type Options = {}; export const LIMIT = 1; export function helper() {}; let state = 0',
    },
    {
      filename: '/repo/src/main/rpc/routes/settings.ts',
      code: 'type Options = {}; const LIMIT = 1; let state = 0; export default {}',
    },
  ],
  invalid: [
    {
      filename: settings,
      code: 'export type { Options } from "./settings.types"; export const settingsService = {}',
      errors: [{ messageId: 'typeExport' }],
    },
    {
      filename: settings,
      code: 'export type * from "./settings.types"; export const settingsService = {}',
      errors: [{ messageId: 'typeExport' }],
    },
    {
      filename: settings,
      code: 'import type { A } from "./x"; export type { A }; export const settingsService = {}',
      errors: [{ messageId: 'typeExport' }],
    },
    {
      filename: settings,
      code: 'import { type A } from "./x"; const settingsService = {}; export { type A, settingsService }',
      errors: [{ messageId: 'reexport' }],
    },
    {
      filename: steam,
      code: [
        'import { promisify } from "node:util"',
        'type Client = {}',
        'interface Options {}',
        'export interface Item {}',
        'const execFileAsync = promisify(() => {})',
        'const STEAM_PAGE_SIZE = 50',
        'let steamworksClient = null',
        'export function initSteamworksClient() {}',
        'const defaultIsSteamRunning = async () => true',
        'export class SteamRemote {}',
      ].join('\n'),
      errors: [
        { messageId: 'type' },
        { messageId: 'type' },
        { messageId: 'type' },
        { messageId: 'constant' },
        { messageId: 'constant' },
        { messageId: 'state' },
        { messageId: 'helper' },
        { messageId: 'helper' },
      ],
    },
    {
      filename: settings,
      code: 'enum Mode { A } export const settingsService = {}',
      errors: [{ messageId: 'type' }],
    },
    {
      filename: settings,
      code: 'var cache = {}; export const settingsService = {}',
      errors: [{ messageId: 'state' }],
    },
    {
      filename: settings,
      code: 'export const settingsService = {}; export const displayService = {}',
      errors: [{ messageId: 'extraService' }],
    },
    {
      filename: steam,
      code: 'class A {} class B {} export const a = new A()',
      errors: [{ messageId: 'extraService' }],
    },
    {
      filename: steam,
      code: 'class A {} export const a = new A(); export const b = A.getInstance()',
      errors: [{ messageId: 'extraService' }],
    },
    {
      filename: steam,
      code: 'export const registry = {}; export class SteamRemote {}',
      errors: [{ messageId: 'extraService' }],
    },
    {
      filename: steam,
      code: 'class A {} export const other = new B()',
      errors: [{ messageId: 'constant' }],
    },
    {
      filename: settings,
      code: 'export const settingsService = {}; export const LIST = [settingsService]',
      errors: [{ messageId: 'constant' }],
    },
    {
      filename: settings,
      code: 'export default {}',
      errors: [{ messageId: 'defaultExport' }],
    },
    {
      filename: settings,
      code: 'export { helper } from "./settings.utils"; export const settingsService = {}',
      errors: [{ messageId: 'reexport' }],
    },
    {
      filename: settings,
      code: 'export * from "./settings.utils"',
      errors: [{ messageId: 'reexport' }],
    },
    {
      filename: settings,
      code: 'import { helper } from "./settings.utils"; export { helper }; export const settingsService = {}',
      errors: [{ messageId: 'reexport' }],
    },
    {
      filename: settings,
      code: 'export const settingsService = {}; settingsService.toString()',
      errors: [{ messageId: 'sideEffect' }],
    },
    {
      filename: settings,
      code: 'declare global { interface Window {} } export const settingsService = {}',
      errors: [{ messageId: 'type' }],
    },
  ],
})
