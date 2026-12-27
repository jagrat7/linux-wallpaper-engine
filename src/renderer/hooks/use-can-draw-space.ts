import { useAtomValue } from '@effect/atom-react'
import { dataOf, rpcQuery } from '@/lib/rpc'

/** Whether the installed renderer places every layer in depth: models and lights in groups and on the timeline too. */
export const useCanDrawSpace = () =>
  useAtomValue(rpcQuery('maker.snapshot'), dataOf)?.canDrawSpace ?? false
