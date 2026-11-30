import { Effect } from 'effect'
import { DisplayRpcs } from '../../../shared/rpc/display'
import { displayService } from '../../services/display'

export const DisplayHandlers = DisplayRpcs.toLayer({
  'display.list': () => Effect.promise(() => displayService.detectDisplays()),
  'display.session': () =>
    Effect.promise(async () => ({ type: await displayService.getDisplaySession() })),
  'display.maxRefreshRate': () =>
    Effect.promise(async () => ({ maxRefreshRate: await displayService.getMaxRefreshRate() })),
})
