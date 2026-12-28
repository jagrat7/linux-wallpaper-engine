import { contextBridge, ipcRenderer, webUtils } from 'electron'
import { RPC_CONNECT_CHANNEL, RPC_PORT_CHANNEL } from '../shared/rpc/port'

// The page asks for a MessagePort to the RPC server. contextBridge cannot pass a
// port, so it arrives through window.postMessage (ADR 0007).
contextBridge.exposeInMainWorld('electronRpc', {
  connect: () => ipcRenderer.send(RPC_CONNECT_CHANNEL),
  // Where a picked file is on disk, which only the preload may ask
  filePath: (file: File) => webUtils.getPathForFile(file),
})

ipcRenderer.on(RPC_PORT_CHANNEL, (event) => {
  window.postMessage(RPC_PORT_CHANNEL, '*', event.ports)
})
