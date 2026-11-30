import { Effect, Queue, Stream } from 'effect'
import { WorkshopRpcs } from '../../../shared/rpc/workshop'
import { WorkshopUnavailable } from '../../../shared/rpc/schema'
import { workshopService, type WorkshopConnectionEvent } from '../../services/workshop/workshop'

// Steam being unreachable is a known failure; anything else is a defect
const callWorkshop = <A>(call: () => Promise<A>) =>
  Effect.tryPromise({
    try: call,
    catch: (error) => {
      if (workshopService.isConnectionError(error)) {
        return new WorkshopUnavailable({ message: error.message })
      }
      throw error
    },
  })

export const WorkshopHandlers = WorkshopRpcs.toLayer({
  'workshop.onConnectionEvent': () =>
    Stream.callback<WorkshopConnectionEvent>((queue) =>
      Effect.acquireRelease(
        Effect.sync(() =>
          workshopService.subscribeToConnectionEvents((event) => Queue.offerUnsafe(queue, event)),
        ),
        (unsubscribe) => Effect.sync(unsubscribe),
      ),
    ),
  'workshop.getItems': (input) => callWorkshop(() => workshopService.query(input)),
  'workshop.discover': (input) => callWorkshop(() => workshopService.discover(input)),
  'workshop.subscribe': ({ workshopId }) =>
    callWorkshop(() => workshopService.subscribe(workshopId)),
  'workshop.unsubscribe': ({ workshopId }) =>
    callWorkshop(() => workshopService.unsubscribe(workshopId)),
  'workshop.status': ({ workshopId }) => callWorkshop(() => workshopService.itemStatus(workshopId)),
})
