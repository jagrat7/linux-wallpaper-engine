import { useAtom } from '@effect/atom-react'
import { AsyncResult } from 'effect/reactivity'
import { errorOf, rpcMutation } from '@/lib/rpc'

const providerListAtom = rpcMutation('provider.mutate', { invalidates: ['settings.get'] })

/**
 * `provider.mutate` for a provider's folder or repository list: refreshes the
 * settings that hold the list, and says why a change was refused.
 */
export function useProviderListMutation() {
  const [result, mutate] = useAtom(providerListAtom)
  const refused =
    AsyncResult.isSuccess(result) && !result.waiting && !result.value.success
      ? (result.value.error ?? 'That change was refused')
      : undefined
  const error = refused ?? (result.waiting ? undefined : errorOf(result)?.message)
  return { mutate, pending: result.waiting, error }
}
