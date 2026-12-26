import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vite-plus/test'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { Effect, Schema } from 'effect'
import { AsyncResult, AtomRegistry } from 'effect/reactivity'
import { RegistryContext, scheduleTask } from '@effect/atom-react'

// The page's globals rpc.ts reads, with no server behind the address
class MemoryStorage {
  readonly items = new Map<string, string>()
  get length() {
    return this.items.size
  }
  key(index: number) {
    return [...this.items.keys()][index] ?? null
  }
  getItem(key: string) {
    return this.items.get(key) ?? null
  }
  setItem(key: string, value: string) {
    this.items.set(key, value)
  }
  removeItem(key: string) {
    this.items.delete(key)
  }
  clear() {
    this.items.clear()
  }
}

const storage = new MemoryStorage()
let registry: AtomRegistry.AtomRegistry

beforeAll(() => {
  vi.stubGlobal('window', new EventTarget())
  vi.stubGlobal('localStorage', storage)
  vi.stubGlobal('location', new URL('http://127.0.0.1:9/'))
})
beforeEach(() => {
  registry = AtomRegistry.make({ scheduleTask })
})
afterEach(() => registry.dispose())
afterAll(() => vi.unstubAllGlobals())

describe('runtime', () => {
  it('reads a localStorage atom on its first read, with no server to connect to', async () => {
    storage.setItem('probe', JSON.stringify('saved'))
    const { localStorageAtom, runtime } = await import('./rpc')
    expect(AsyncResult.isSuccess(registry.get(runtime))).toBe(true)
    expect(registry.get(localStorageAtom('probe', Schema.String, 'default'))).toBe('saved')
  })

  it('still starts when the browser blocks site storage, keeping preferences in memory', async () => {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get: () => {
        throw new DOMException('The operation is insecure.', 'SecurityError')
      },
    })
    try {
      const { localStorageAtom, runtime } = await import('./rpc')
      expect(AsyncResult.isSuccess(registry.get(runtime))).toBe(true)
      const atom = localStorageAtom('blocked', Schema.String, 'default')
      expect(registry.get(atom)).toBe('default')
      registry.set(atom, 'changed')
      expect(registry.get(atom)).toBe('changed')
    } finally {
      vi.stubGlobal('localStorage', storage)
    }
  })
})

describe('useAtomCall', () => {
  it('settles each of several calls on their way at once with its own result', async () => {
    const { rpcCalls, useAtomCall } = await import('./rpc')
    const calls = rpcCalls((input: { value: number; wait: number }) =>
      input.value < 0
        ? Effect.fail(new Error(`failed ${input.value}`)).pipe(Effect.delay(input.wait))
        : Effect.succeed(input.value).pipe(Effect.delay(input.wait)),
    )
    let send: ((input: { value: number; wait: number }) => Promise<number>) | undefined
    const Caller = () => {
      send = useAtomCall(calls)
      return null
    }
    renderToString(
      createElement(RegistryContext.Provider, { value: registry }, createElement(Caller)),
    )
    if (!send) throw new Error('the hook did not run')

    const slow = send({ value: 1, wait: 30 })
    const fast = send({ value: 2, wait: 0 })
    const failing = send({ value: -3, wait: 10 })
    await expect(fast).resolves.toBe(2)
    await expect(failing).rejects.toThrow('failed -3')
    await expect(slow).resolves.toBe(1)
  })
})
