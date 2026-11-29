import { ipcMain, MessageChannelMain, type BrowserWindow, type MessagePortMain } from 'electron'
import { RPC_CONNECT_CHANNEL, RPC_PORT_CHANNEL } from '../../shared/contracts/app'
import { portAsWebSocket } from '../../shared/rpc/port'
import { acceptSocket } from './server'

const mainPort = (port: MessagePortMain) =>
  portAsWebSocket({
    postMessage: (data) => port.postMessage(data),
    close: () => port.close(),
    listen(onMessage, onClose) {
      port.on('message', (event) => onMessage(event.data))
      port.on('close', onClose)
      port.start()
    },
  })

/**
 * Serves the RPC group to `window`: each `rpc:connect` from its page gets a new
 * MessagePort, and the port is one RPC client until the page reloads or closes.
 */
export function serveRpcToWindow(window: BrowserWindow) {
  const contents = window.webContents
  ipcMain.on(RPC_CONNECT_CHANNEL, (event) => {
    if (event.sender !== contents) return
    const { port1, port2 } = new MessageChannelMain()
    acceptSocket(mainPort(port1))
    contents.once('destroyed', () => port1.close())
    contents.postMessage(RPC_PORT_CHANNEL, null, [port2])
  })
}
