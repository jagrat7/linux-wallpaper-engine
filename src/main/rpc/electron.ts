import {
  ipcMain,
  MessageChannelMain,
  type BrowserWindow,
  type IpcMainEvent,
  type MessagePortMain,
} from 'electron'
import { portAsWebSocket, RPC_CONNECT_CHANNEL, RPC_PORT_CHANNEL } from '../../shared/rpc/port'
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
 * A reload keeps the same WebContents, so each port drops its teardown hook once
 * it closes, and the window's connect listener goes when its WebContents does.
 */
export function serveRpcToWindow(window: BrowserWindow) {
  const contents = window.webContents
  const onConnect = (event: IpcMainEvent) => {
    if (event.sender !== contents) return
    const { port1, port2 } = new MessageChannelMain()
    const closePort = () => port1.close()
    contents.once('destroyed', closePort)
    port1.once('close', () => contents.off('destroyed', closePort))
    acceptSocket(mainPort(port1))
    contents.postMessage(RPC_PORT_CHANNEL, null, [port2])
  }
  ipcMain.on(RPC_CONNECT_CHANNEL, onConnect)
  contents.once('destroyed', () => ipcMain.off(RPC_CONNECT_CHANNEL, onConnect))
}
