import { lazy, Suspense, useState, type ComponentProps, type ReactNode } from 'react'
import type { MakerDocument, MakerPaint } from '@wallpaperx/contracts/maker'
import type { MakerChange } from '@/hooks/use-maker-editor'
import { loadPicture, writeSource, type EditedPicture } from '@/hooks/use-puppet-editor'
import { cutUp, pixelsOf } from '@/lib/cutout/cut'
import type { PictureLayer } from '@/lib/maker'
import { call, rpcCalls, useAtomCall } from '@/lib/rpc'
import { BoneContext } from './bone-context'
import { PictureContext, type PhotoshopLink } from './picture-context'
import { PuppetHost } from './puppet/puppet-host'

// Most projects never open it
const CutoutDialog = lazy(async () => ({
  default: (await import('./cutout/cutout-dialog')).CutoutDialog,
}))

const puppetCalls = rpcCalls((input: { id: string; texture: string; source?: string }) =>
  call('maker.mutate', { kind: 'puppet', ...input }),
)

interface PictureToolsProps {
  bones: ComponentProps<typeof BoneContext>['value']
  projectId: string
  document: MakerDocument
  change: MakerChange
  select: (layerId: number) => void
  importTexture: (file: File, target?: 'texture' | MakerPaint) => Promise<string | null>
  /** Brings changes in the Photoshop file a layer came from over to it. */
  updatePhotoshop: (layerId: number, from: PhotoshopLink) => void
  onError: (message: string) => void
  onNote: (message: string) => void
  children: ReactNode
}

/** What pictures are worked on with in windows of their own: puppets, and cutting them up. */
export function PictureTools({
  bones,
  projectId,
  document,
  change,
  select,
  importTexture,
  updatePhotoshop,
  onError,
  onNote,
  children,
}: PictureToolsProps) {
  const [opening, setOpening] = useState(false)
  const [cutting, setCutting] = useState<{ layer: PictureLayer; picture: EditedPicture } | null>(
    null,
  )
  const callPuppet = useAtomCall(puppetCalls)

  const cutOut = async (layerId: number) => {
    const layer = document.layers.find(({ id }) => id === layerId)
    if (layer?.kind !== 'image' || !layer.texture || opening) return
    setOpening(true)
    try {
      const result = await callPuppet({ id: projectId, texture: layer.texture })
      if (!result.success) throw new Error(result.error)
      if (!result.puppet?.image) throw new Error('The picture could not be read')
      setCutting({ layer, picture: await loadPicture(result.puppet.image, layer.texture) })
    } catch (error) {
      onError(error instanceof Error ? error.message : 'The picture could not be read')
    } finally {
      setOpening(false)
    }
  }

  return (
    <BoneContext value={bones}>
      <PictureContext value={{ cutOut: (id) => void cutOut(id), opening, update: updatePhotoshop }}>
        <PuppetHost
          projectId={projectId}
          document={document}
          change={change}
          saveMask={(file) => importTexture(file, 'mask')}
          onError={onError}
        >
          {children}
        </PuppetHost>
        {cutting && (
          <Suspense fallback={null}>
            <CutoutDialog
              name={cutting.layer.name}
              picture={cutting.picture}
              onClose={() => setCutting(null)}
              onCut={async (result, models) => {
                const { layer, picture } = cutting
                try {
                  const { edit, note } = await cutUp({
                    ...result,
                    layer,
                    picture: pixelsOf(picture.image, picture.width, picture.height),
                    models,
                    save: (file) => importTexture(file),
                    savePuppet: async (texture, source) => {
                      const saved = await callPuppet({
                        id: projectId,
                        texture,
                        source: writeSource(source),
                      })
                      if (!saved.success) throw new Error(saved.error)
                      return saved.puppet ?? {}
                    },
                  })
                  change((current) => {
                    const next = edit(current)
                    const place = next.layers.findIndex(({ id }) => id === layer.id)
                    select(next.layers[place + 1]?.id ?? layer.id)
                    return next
                  })
                  if (note) onNote(note)
                  setCutting(null)
                  return null
                } catch (error) {
                  return error instanceof Error ? error.message : 'The picture could not be cut up'
                }
              }}
            />
          </Suspense>
        )}
      </PictureContext>
    </BoneContext>
  )
}
