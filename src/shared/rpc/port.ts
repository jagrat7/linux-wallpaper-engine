import type { Socket } from 'effect/socket'

// IPC the preload uses to hand the page a MessagePort to the RPC server (ADR 0007)
export const RPC_CONNECT_CHANNEL = 'rpc:connect'
export const RPC_PORT_CHANNEL = 'rpc:port'

type SocketEventType = 'open' | 'message' | 'error' | 'close'
type Listener = (event: Socket.WebSocketEvent) => void

/** The two ends of a MessagePort that differ between Electron main and the page. */
export interface PortLike {
  postMessage(data: string): void
  close(): void
  /** Starts delivery, which waits until then; calls `onClose` when the other end goes away. */
  listen(onMessage: (data: unknown) => void, onClose: () => void): void
}

/**
 * A MessagePort dressed as an open WebSocket, so `Socket.fromWebSocket` and the
 * built-in RPC socket protocol can carry it (ADR 0007).
 */
export function portAsWebSocket(port: PortLike): Socket.WebSocketLike {
  const listeners = new Map<SocketEventType, Map<Listener, boolean>>()
  let readyState = 1

  const emit = (type: SocketEventType, event: Socket.WebSocketEvent) => {
    for (const [listener, once] of listeners.get(type) ?? []) {
      if (once) listeners.get(type)?.delete(listener)
      listener(event)
    }
  }
  const closed = () => {
    if (readyState === 3) return
    readyState = 3
    emit('close', { type: 'close', code: 1000 })
  }

  // The port holds messages until it starts, so start it once someone reads them
  let listening = false
  const listen = () => {
    if (listening) return
    listening = true
    port.listen((data) => emit('message', { type: 'message', data }), closed)
  }

  return {
    get readyState() {
      return readyState
    },
    addEventListener(type, listener, options) {
      const forType = listeners.get(type) ?? new Map<Listener, boolean>()
      forType.set(listener, options?.once === true)
      listeners.set(type, forType)
      if (type === 'message') listen()
    },
    removeEventListener(type, listener) {
      listeners.get(type)?.delete(listener)
    },
    send(data) {
      if (readyState === 1)
        port.postMessage(typeof data === 'string' ? data : new TextDecoder().decode(data))
    },
    close() {
      port.close()
      closed()
    },
  }
}
