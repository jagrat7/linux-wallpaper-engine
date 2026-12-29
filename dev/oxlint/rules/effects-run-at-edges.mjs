import path from 'node:path'
import { fileURLToPath } from 'node:url'

const projectRoot = fileURLToPath(new URL('../../../', import.meta.url))

// Effect.runPromise, runtime.runFork, Effect.runSyncExitWith, ...
const RUN = /^run(?:Promise|Sync|Fork|Callback)(?:Exit)?(?:With)?$/

const propertyName = (node) => {
  if (!node) return null
  if (node.type === 'Identifier') return node.name
  if (node.type === 'Literal' && typeof node.value === 'string') return node.value
  return null
}

const isManagedRuntime = (node) => node?.type === 'Identifier' && node.name === 'ManagedRuntime'

/**
 * Effects run at the app's edges only (docs/adr/0015): inside, they are
 * composed with `yield*`, and a callback that has to start one uses a
 * `FiberSet.makeRuntime()` made in its scope. Reports `Effect.run*`, a
 * runtime's `run*` and `ManagedRuntime.make` in any file the `allow` globs,
 * relative to the project root, leave out.
 */
export default {
  meta: {
    type: 'problem',
    schema: [
      {
        type: 'object',
        properties: {
          allow: { type: 'array', items: { type: 'string' } },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      run: "`{{name}}` runs an effect away from the app's edges. Return the effect and `yield*` it, or fork from a callback with a `FiberSet.makeRuntime()` made in the scope (docs/adr/0015).",
      runtime:
        'A runtime made away from the edges. The app has one runtime, `makeAppRuntime` in src/main/runtime.ts, and the renderer one atom runtime, in src/renderer/lib/rpc.ts (docs/adr/0015).',
    },
  },
  create(context) {
    const allow = context.options[0]?.allow ?? []
    const relative = path
      .relative(projectRoot, path.resolve(context.filename))
      .split(path.sep)
      .join('/')
    if (allow.some((glob) => path.matchesGlob(relative, glob))) return {}

    const reportRun = (node, name) => context.report({ node, messageId: 'run', data: { name } })

    return {
      MemberExpression(node) {
        const name = propertyName(node.property)
        if (name !== null && RUN.test(name)) {
          reportRun(node, name)
          return
        }
        if (name === 'make' && isManagedRuntime(node.object)) {
          context.report({ node, messageId: 'runtime' })
        }
      },
      // const { runPromise } = runtime
      Property(node) {
        if (node.parent?.type !== 'ObjectPattern') return
        const name = propertyName(node.key)
        if (name !== null && RUN.test(name)) reportRun(node, name)
      },
      // import { runPromise } from 'effect/Effect'
      ImportSpecifier(node) {
        const name = propertyName(node.imported)
        if (name !== null && RUN.test(name)) reportRun(node, name)
      },
    }
  },
}
