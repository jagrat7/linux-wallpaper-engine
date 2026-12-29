import { Effect } from 'effect'
import { MakerRpcs } from '../../../shared/rpc/maker'
import { MakerService } from '../../services/maker/maker'

export const MakerHandlers = MakerRpcs.toLayer(
  Effect.gen(function* () {
    const maker = yield* MakerService
    return {
      'maker.snapshot': () => maker.snapshot,
      'maker.mutate': (action) => maker.mutate(action),
      'maker.render': ({ id }) => maker.render(id),
      'maker.renderVideo': (input) => maker.renderVideo(input),
    }
  }),
)
