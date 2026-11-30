import { afterAll, beforeAll, describe, expect, it, vi } from 'vite-plus/test'
import { EventEmitter } from 'node:events'
import type { MessagePort } from 'node:worker_threads'
import type { BrowserWindow } from 'electron'
import { QueryObserver } from '@tanstack/react-query'
import { Effect, Fiber, Layer } from 'effect'
import { RpcSerialization, RpcServer } from 'effect/rpc'
import type { Socket } from 'effect/socket'
import { HealthRpcs } from '../../shared/rpc'
import { RPC_CONNECT_CHANNEL, RPC_PORT_CHANNEL } from '../../shared/rpc/port'
import { acceptingSocketServer } from '../utils/rpc'

// Electron's IPC, MessageChannelMain and the page's window, faked around the real
// preload, serveRpcToWindow and renderer client, so the whole port handoff runs.
const fake = await vi.hoisted(async () => {
  const events = await import('node:events')
  const { MessageChannel } = await import('node:worker_threads')

  const page = Object.assign(new EventTarget(), {
    postMessage: (data: unknown, _origin: string, ports: unknown[]) =>
      page.dispatchEvent(Object.assign(new Event('message'), { data, source: page, ports })),
  })

  const preloadListeners = new Map<string, (event: { ports: unknown[] }) => void>()
  const contents = Object.assign(new events.EventEmitter(), {
    postMessage: (channel: string, _message: unknown, ports: unknown[]) =>
      preloadListeners.get(channel)?.({ ports }),
  })
  const ipcMain = new events.EventEmitter()
  const mainPorts: { close(): void }[] = []

  // A MessagePortMain is an EventEmitter whose 'message' events carry `{ data }`
  class MessagePortMain {
    constructor(private readonly port: MessagePort) {}
    on(type: string, listener: (value: unknown) => void) {
      this.port.on(type, type === 'message' ? (data: unknown) => listener({ data }) : listener)
    }
    once(type: string, listener: () => void) {
      this.port.once(type, listener)
    }
    start() {
      this.port.start()
    }
    close() {
      this.port.close()
    }
    postMessage(data: unknown) {
      this.port.postMessage(data, [])
    }
  }

  class MessageChannelMain {
    port1: MessagePortMain
    port2: MessagePort
    constructor() {
      const channel = new MessageChannel()
      this.port1 = new MessagePortMain(channel.port1)
      this.port2 = channel.port2
      mainPorts.push(this.port1)
    }
  }

  return {
    page,
    contents,
    ipcMain,
    mainPorts,
    electron: {
      ipcMain,
      MessageChannelMain,
      ipcRenderer: {
        send: (channel: string) => ipcMain.emit(channel, { sender: contents }),
        on: (channel: string, listener: (event: { ports: unknown[] }) => void) =>
          preloadListeners.set(channel, listener),
      },
      contextBridge: {
        exposeInMainWorld: (key: string, api: unknown) => {
          Reflect.set(page, key, api)
          Reflect.set(globalThis, key, api)
        },
      },
    },
    accept: (_connection: Socket.WebSocketLike) => {},
  }
})

vi.mock('electron', () => fake.electron)
vi.mock('./server', () => ({
  acceptSocket: (connection: Socket.WebSocketLike) => fake.accept(connection),
}))

const waitFor = async (check: () => boolean) => {
  const deadline = Date.now() + 2000
  while (!check()) {
    if (Date.now() > deadline) throw new Error('timed out')
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

const destroyedHooks = (contents: EventEmitter) => contents.listenerCount('destroyed')
const connectListeners = () => fake.ipcMain.listenerCount(RPC_CONNECT_CHANNEL)

let server: Fiber.Fiber<never, unknown>
let renderer: typeof import('../../renderer/lib/rpc')

beforeAll(async () => {
  vi.stubGlobal('window', fake.page)

  const sockets = acceptingSocketServer()
  fake.accept = sockets.accept
  server = Effect.runFork(
    Layer.launch(
      RpcServer.layer(HealthRpcs).pipe(
        Layer.provide(HealthRpcs.toLayer({ health: () => Effect.succeed({ status: 'ok' }) })),
        Layer.provide(RpcServer.layerProtocolSocketServer),
        Layer.provide(sockets.layer),
        Layer.provide(RpcSerialization.layerJson),
      ),
    ),
  )

  const { serveRpcToWindow } = await import('./electron')
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a fake window
  serveRpcToWindow({ webContents: fake.contents } as unknown as BrowserWindow)
  await import('../../preload/preload')
  renderer = await import('../../renderer/lib/rpc')
})

afterAll(async () => {
  await renderer.disposeRpcClient()
  renderer.queryClient.clear()
  await Effect.runPromise(Fiber.interrupt(server))
  vi.unstubAllGlobals()
})

describe('the window RPC handshake', () => {
  it('hands the page a port through the preload and answers calls over it', async () => {
    await expect(renderer.rpcCall('health')).resolves.toEqual({ status: 'ok' })
    expect(fake.mainPorts).toHaveLength(1)
  })

  it('reconnects and refetches active queries after the port closes, without keeping old ports', async () => {
    const query = renderer.rpcQuery('health')
    const observer = new QueryObserver(renderer.queryClient, query)
    const unsubscribe = observer.subscribe(() => {})
    const updates = () => renderer.queryClient.getQueryState(query.queryKey)?.dataUpdateCount ?? 0
    await waitFor(() => observer.getCurrentResult().isSuccess)

    try {
      for (let reconnect = 1; reconnect <= 3; reconnect++) {
        const before = updates()
        fake.mainPorts.at(-1)?.close()
        await waitFor(() => fake.mainPorts.length === reconnect + 1)
        // Only a refetch of the observed query bumps its update count; nothing calls it directly
        await waitFor(() => updates() > before)
      }
    } finally {
      unsubscribe()
    }

    // The window's own teardown hook and the current port's
    expect(destroyedHooks(fake.contents)).toBe(2)
    expect(connectListeners()).toBe(1)
  })
})

describe('serveRpcToWindow', () => {
  it('drops each reloaded page’s port and the window’s listener once the window is destroyed', async () => {
    const contents = Object.assign(new EventEmitter(), {
      postMessage: vi.fn<(channel: string, message: null, ports: MessagePort[]) => void>(),
    })
    const { serveRpcToWindow } = await import('./electron')
    const before = connectListeners()
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a fake window
    serveRpcToWindow({ webContents: contents } as unknown as BrowserWindow)

    // Each reload sends a new connect from the same WebContents; the old page's port goes away
    for (let page = 0; page < 5; page++) {
      fake.ipcMain.emit(RPC_CONNECT_CHANNEL, { sender: contents })
      const [channel, , [pagePort]] = contents.postMessage.mock.calls.at(-1)!
      expect(channel).toBe(RPC_PORT_CHANNEL)
      if (page < 4) pagePort.close()
    }
    await waitFor(() => destroyedHooks(contents) === 2)

    // A connect from another window is not this window's
    fake.ipcMain.emit(RPC_CONNECT_CHANNEL, { sender: new EventEmitter() })
    expect(contents.postMessage).toHaveBeenCalledTimes(5)

    contents.emit('destroyed')
    expect(destroyedHooks(contents)).toBe(0)
    expect(connectListeners()).toBe(before)
  })
})
