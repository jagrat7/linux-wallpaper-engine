import * as net from 'node:net'

/** A proxy on 127.0.0.1 that refuses every request, and the hosts the app asked it for. */
export interface NetworkBlock {
  /** For the app's environment: its main process and its Chromium send every request to the proxy. */
  vars: Record<string, string>
  /** Each `host:port` the app tried to reach, in order. */
  attempts: () => string[]
  close: () => Promise<void>
}

/**
 * Keeps a packaged app off the internet. Node's `fetch` in the main process
 * goes through `HTTPS_PROXY` with `NODE_USE_ENV_PROXY=1`, and Chromium reads the
 * same variables outside GNOME and KDE (`XDG_CURRENT_DESKTOP=test`), so remotes,
 * thumbnails and Chromium's own updates all reach the proxy, which answers 403.
 * Loopback is left alone, so the debugging port still works.
 */
export const blockNetwork = async (): Promise<NetworkBlock> => {
  const attempts: string[] = []
  const sockets = new Set<net.Socket>()
  const server = net.createServer((socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
    socket.on('error', () => socket.destroy())
    socket.once('data', (chunk) => {
      // `CONNECT host:443 HTTP/1.1`, or `GET http://host/path HTTP/1.1`
      const [, target = ''] = chunk.toString('latin1').split('\r\n')[0]?.split(' ') ?? []
      attempts.push(target.replace(/^https?:\/\//, '').split('/')[0] ?? target)
      socket.end('HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n')
    })
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const address = server.address()
  if (typeof address !== 'object' || !address) throw new Error('the proxy has no port')
  const proxy = `http://127.0.0.1:${address.port}`
  const bypass = 'localhost,127.0.0.1,::1'
  return {
    vars: {
      NODE_USE_ENV_PROXY: '1',
      HTTPS_PROXY: proxy,
      HTTP_PROXY: proxy,
      https_proxy: proxy,
      http_proxy: proxy,
      NO_PROXY: bypass,
      no_proxy: bypass,
    },
    attempts: () => [...attempts],
    close: () =>
      new Promise<void>((resolve) => {
        for (const socket of sockets) socket.destroy()
        server.close(() => resolve())
      }),
  }
}
