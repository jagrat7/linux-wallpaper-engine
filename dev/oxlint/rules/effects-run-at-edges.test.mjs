import path from 'node:path'
import { RuleTester } from 'vite-plus/lint/plugins-dev'
import { describe, it } from 'vite-plus/test'
import effectsRunAtEdges from './effects-run-at-edges.mjs'

RuleTester.describe = describe
RuleTester.it = it

const tester = new RuleTester({ languageOptions: { parserOptions: { lang: 'ts' } } })
const filename = (file) => path.join(process.cwd(), file)
const options = [{ allow: ['src/main/main.ts', 'src/main/development/**', '**/*.test.ts'] }]

tester.run('effects-run-at-edges', effectsRunAtEdges, {
  valid: [
    {
      filename: filename('src/main/main.ts'),
      options,
      code: "app.on('ready', () => runtime.runFork(supervisor.dispatch({ kind: 'restart' })))",
    },
    {
      filename: filename('src/main/development/media.ts'),
      options,
      code: 'const wallpapers = await runtime.runPromise(readLibrary)',
    },
    {
      filename: filename('src/main/services/host-programs/host-program.test.ts'),
      options,
      code: 'const state = await Effect.runPromise(hostPrograms.query([engine]))',
    },
    {
      filename: filename('src/main/services/compatibility.ts'),
      options,
      code: "const runFork = yield* FiberSet.makeRuntime()\nproc.on('exit', () => runFork(record))",
    },
    {
      filename: filename('src/main/services/providers/provider.ts'),
      options,
      code: 'yield* Stream.runForEach(changes, refresh)\nyield* Stream.runDrain(watch)',
    },
    {
      filename: filename('src/main/services/providers/provider.ts'),
      options,
      code: 'const runner = { run: () => effect }\nrunner.run()',
    },
    {
      filename: filename('src/renderer/lib/rpc.ts'),
      options,
      code: 'export const runtime = Atom.runtime(layer)',
    },
  ],
  invalid: [
    {
      filename: filename('src/main/services/remotes/remote.ts'),
      options,
      code: 'Effect.runFork(Scope.close(scope, Exit.void))',
      errors: [{ messageId: 'run', data: { name: 'runFork' } }],
    },
    {
      filename: filename('src/main/rpc/routes/playlist.ts'),
      options,
      code: 'placements: () => Effect.runPromise(stamp)',
      errors: [{ messageId: 'run', data: { name: 'runPromise' } }],
    },
    {
      filename: filename('src/main/utils/tray.ts'),
      options,
      code: 'startup = runtime.runFork(startTray(options))',
      errors: [{ messageId: 'run', data: { name: 'runFork' } }],
    },
    {
      filename: filename('src/main/services/providers/provider.ts'),
      options,
      code: 'const runSync = Effect.runSyncWith(yield* Effect.context())',
      errors: [{ messageId: 'run', data: { name: 'runSyncWith' } }],
    },
    {
      filename: filename('src/main/rpc/client.ts'),
      options,
      code: 'call.pipe(Effect.provide(handlers), runtime.runPromise)',
      errors: [{ messageId: 'run', data: { name: 'runPromise' } }],
    },
    {
      filename: filename('src/main/utils/rpc.ts'),
      options,
      code: "const exit = Effect['runSyncExit'](Queue.unbounded())",
      errors: [{ messageId: 'run', data: { name: 'runSyncExit' } }],
    },
    {
      filename: filename('src/renderer/hooks/use-wallpaper-actions.ts'),
      options,
      code: 'const { runPromise } = runtime',
      errors: [{ messageId: 'run', data: { name: 'runPromise' } }],
    },
    {
      filename: filename('src/renderer/components/maker/maker-editor.tsx'),
      options,
      code: "import { runPromise } from 'effect/Effect'",
      errors: [{ messageId: 'run', data: { name: 'runPromise' } }],
    },
    {
      filename: filename('src/main/services/database/database.utils.ts'),
      options,
      code: 'const runtime = ManagedRuntime.make(layer(options))',
      errors: [{ messageId: 'runtime' }],
    },
  ],
})
