import http from 'node:http'
import { WebSocketServer } from 'ws'
import { acceptSocket } from '../rpc/server.ts'
import { DEV_API_PATH, DEV_MEDIA_PATH, devBackendPort } from '@wallpaperx/contracts/development'
import { serveMedia } from './media.ts'
import { serviceOf, type AppRuntime } from '../runtime.ts'
import { ProviderService } from '../services/providers/provider.ts'

// Dev only: lets the renderer dev server opened in a browser tab use this backend.
// Serves the RPC group over WebSocket and wallpaper media over HTTP.
export async function startDevGateway(devServerUrl: string, runtime: AppRuntime) {
  const provider = serviceOf(runtime, ProviderService)
  const allowedOrigin = new URL(devServerUrl).origin
  const server = http.createServer((req, res) => {
    const pathname = new URL(req.url ?? '/', 'http://localhost').pathname
    if (pathname !== DEV_MEDIA_PATH) {
      res.writeHead(404).end()
      return
    }
    void serveMedia(provider, req, res).catch(() => {
      if (!res.headersSent) res.writeHead(500).end()
      else res.destroy()
    })
  })
  const wss = new WebSocketServer({ noServer: true, path: DEV_API_PATH })
  server.on('upgrade', (req, socket, head) => {
    if (req.headers.origin !== allowedOrigin) {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
      socket.destroy()
      return
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req))
  })
  wss.on('connection', (ws) => acceptSocket(ws))
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(devBackendPort(process.env), '127.0.0.1', resolve)
  })
}
