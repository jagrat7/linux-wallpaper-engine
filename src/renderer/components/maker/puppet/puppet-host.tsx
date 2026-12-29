import { createContext, lazy, Suspense, useState, type ReactNode } from 'react'
import type { MakerDocument } from '@wallpaperx/contracts/maker'
import type { PuppetSource } from '@wallpaperx/contracts/puppet'
import { parsePuppet } from '@wallpaperx/puppet/compile'
import { newPuppet } from '@wallpaperx/puppet/mesh'
import type { MakerChange } from '@/hooks/use-maker-editor'
import { loadPicture, type EditedPicture } from '@/hooks/use-puppet-editor'
import { fromSkeleton, takePuppet } from '@/lib/puppet-layer'
import { call, rpcCalls, useAtomCall } from '@/lib/rpc'

// The editor is large, and most projects have no puppets
const PuppetEditor = lazy(async () => ({ default: (await import('./puppet-editor')).PuppetEditor }))

const puppetCalls = rpcCalls(
  (input: { id: string; texture: string; model?: string; source?: string }) =>
    call('maker.mutate', { kind: 'puppet', ...input }),
)
const textureCalls = rpcCalls((input: { id: string; texture: string }) =>
  call('maker.mutate', { kind: 'readTexture', ...input }),
)

/** Opens the puppet editor on a picture. */
export const PuppetContext = createContext<{ open: (layerId: number) => void; opening: boolean }>({
  open: () => undefined,
  opening: false,
})

interface PuppetHostProps {
  projectId: string
  document: MakerDocument
  change: MakerChange
  /** Imports a painted mask into the project, returning its texture. */
  saveMask: (file: File) => Promise<string | null>
  onError: (message: string) => void
  children: ReactNode
}

/** Holds the puppet being edited, over the scene it is in. */
export function PuppetHost({
  projectId,
  document,
  change,
  saveMask,
  onError,
  children,
}: PuppetHostProps) {
  const [opening, setOpening] = useState(false)
  const [edited, setEdited] = useState<{
    layerId: number
    name: string
    model?: string
    source: PuppetSource
    picture: EditedPicture
  } | null>(null)
  const callPuppet = useAtomCall(puppetCalls)
  const callTexture = useAtomCall(textureCalls)

  const open = async (layerId: number) => {
    const layer = document.layers.find(({ id }) => id === layerId)
    if (layer?.kind !== 'image' || !layer.texture || opening) return
    setOpening(true)
    try {
      const { texture, skeleton, name } = layer
      const model = layer.puppet?.source ? layer.puppet.model : undefined
      const result = await callPuppet({ id: projectId, texture, model })
      if (!result.success) throw new Error(result.error)
      if (!result.puppet?.image) throw new Error('The picture could not be read')
      const picture = await loadPicture(result.puppet.image, texture)
      const source = result.puppet.source
        ? parsePuppet(result.puppet.source)
        : skeleton
          ? fromSkeleton(skeleton, texture, picture)
          : newPuppet(texture, picture)
      if (source.puppet.faces.length === 0)
        throw new Error('There is nothing drawn on this picture')
      setEdited({ layerId, name, model, source, picture })
    } catch (error) {
      onError(error instanceof Error ? error.message : 'The puppet could not be opened')
    } finally {
      setOpening(false)
    }
  }

  return (
    <PuppetContext value={{ open: (id) => void open(id), opening }}>
      {children}
      {edited && (
        <Suspense fallback={null}>
          <PuppetEditor
            name={edited.name}
            source={edited.source}
            picture={edited.picture}
            animate={edited.model !== undefined}
            files={{
              saveMask,
              readTexture: async (texture) => {
                const result = await callTexture({ id: projectId, texture }).catch(() => null)
                return result?.success ? (result.image ?? null) : null
              },
            }}
            onClose={() => setEdited(null)}
            onSave={async (source) => {
              const { layerId, picture } = edited
              const result = await callPuppet({
                id: projectId,
                texture: picture.stem,
                source,
              }).catch(() => null)
              if (!result?.success || !result.puppet) {
                return result && !result.success ? result.error : 'The puppet could not be saved'
              }
              takePuppet(change, layerId, result.puppet)
              setEdited(null)
              return null
            }}
          />
        </Suspense>
      )}
    </PuppetContext>
  )
}
