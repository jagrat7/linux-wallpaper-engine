import type { EventEmitter } from 'node:events'
import type { Readable } from 'node:stream'

/**
 * What the check reads of a backend: its stderr and how it ended. A process, or
 * the part of a shared one's output that belongs to a wallpaper.
 */
export interface BackendOutput {
  stderr: Readable | null
  on: EventEmitter['on']
  off: EventEmitter['off']
}
