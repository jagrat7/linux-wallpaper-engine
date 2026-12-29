import { useState } from 'react'
import { useAtomSet } from '@effect/atom-react'
import { useNavigate } from '@tanstack/react-router'
import type { MakerAction } from '@wallpaperx/contracts/maker'
import { call, invalidateAtom, rpcCalls, useAtomCall } from '@/lib/rpc'

type Create = Extract<MakerAction, { kind: 'create' }>
const createCalls = rpcCalls((action: Create) => call('maker.mutate', action))

/** Open the new project only after the editor's project list contains it. */
export function useCreateProject() {
  const navigate = useNavigate()
  const create = useAtomCall(createCalls)
  const refresh = useAtomSet(invalidateAtom, { mode: 'promise' })
  const [creating, setCreating] = useState(false)

  const start = async (action: Create) => {
    setCreating(true)
    try {
      const result = await create(action)
      if (!result.success) throw new Error(result.error)
      if (!result.project) throw new Error('The wallpaper could not be created')
      await refresh(['maker.snapshot'])
      await navigate({ to: '/create/editor', search: { id: result.project.id } })
    } finally {
      setCreating(false)
    }
  }
  return { start, creating }
}
