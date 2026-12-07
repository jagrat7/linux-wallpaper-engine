import { Effect } from 'effect'
import { MakerRpcs } from '../../../shared/rpc/maker'
import { makerService } from '../../services/maker/maker'

export const MakerHandlers = MakerRpcs.toLayer({
  'maker.snapshot': () => Effect.promise(() => makerService.snapshot()),
  'maker.mutate': (action) => Effect.promise(() => makerService.mutate(action)),
  'maker.render': ({ id }) => Effect.promise(() => makerService.render(id)),
})
