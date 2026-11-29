import { contextBridge, ipcRenderer } from 'electron'
import { RPC_CONNECT_CHANNEL, RPC_PORT_CHANNEL } from '../shared/contracts/app'

// The page asks for a MessagePort to the RPC server. contextBridge cannot pass a
// port, so it arrives through window.postMessage (ADR 0007).
contextBridge.exposeInMainWorld('electronRpc', {
  connect: () => ipcRenderer.send(RPC_CONNECT_CHANNEL),
})

ipcRenderer.on(RPC_PORT_CHANNEL, (event) => {
  window.postMessage(RPC_PORT_CHANNEL, '*', event.ports)
})
