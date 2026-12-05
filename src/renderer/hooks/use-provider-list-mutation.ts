import { useMutation } from '@tanstack/react-query'
import { invalidate, rpcMutation } from '@/lib/rpc'

/**
 * `provider.mutate` for a provider's folder or repository list: refreshes the
 * settings that hold the list, and says why a change was refused.
 */
export function useProviderListMutation() {
  const mutation = useMutation({
    ...rpcMutation('provider.mutate'),
    onSuccess: (result) => {
      if (result.success) void invalidate('settings.get')
    },
  })
  const error =
    mutation.data && !mutation.data.success
      ? (mutation.data.error ?? 'That change was refused')
      : mutation.error?.message
  return { mutation, error }
}
