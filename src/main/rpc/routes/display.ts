import { Effect } from 'effect'
import { DisplayRpcs } from '../../../shared/rpc/display'
import { DisplayService } from '../../services/display'

export const DisplayHandlers = DisplayRpcs.toLayer(
  Effect.gen(function* () {
    const display = yield* DisplayService
    return {
      'display.list': () => display.detectDisplays,
      'display.session': () => Effect.map(display.getDisplaySession, (type) => ({ type })),
      'display.maxRefreshRate': () =>
        Effect.map(display.getMaxRefreshRate, (maxRefreshRate) => ({ maxRefreshRate })),
    }
  }),
)
