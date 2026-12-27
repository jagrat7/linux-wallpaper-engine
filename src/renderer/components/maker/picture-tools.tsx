import type { ComponentProps, ReactNode } from 'react'
import type { MakerDocument, MakerPaint } from '@wallpaperx/contracts/maker'
import type { MakerChange } from '@/hooks/use-maker-editor'
import { BoneContext } from './bone-context'
import { PictureContext, type PhotoshopLink } from './picture-context'
import { PuppetHost } from './puppet/puppet-host'

interface PictureToolsProps {
  bones: ComponentProps<typeof BoneContext>['value']
  projectId: string
  document: MakerDocument
  change: MakerChange
  importTexture: (file: File, target?: 'texture' | MakerPaint) => Promise<string | null>
  /** Brings changes in the Photoshop file a layer came from over to it. */
  updatePhotoshop: (layerId: number, from: PhotoshopLink) => void
  onError: (message: string) => void
  children: ReactNode
}

/** What pictures are worked on with, in windows of their own and from the side panel. */
export function PictureTools({
  bones,
  projectId,
  document,
  change,
  importTexture,
  updatePhotoshop,
  onError,
  children,
}: PictureToolsProps) {
  return (
    <BoneContext value={bones}>
      <PictureContext value={{ update: updatePhotoshop }}>
        <PuppetHost
          projectId={projectId}
          document={document}
          change={change}
          saveMask={(file) => importTexture(file, 'mask')}
          onError={onError}
        >
          {children}
        </PuppetHost>
      </PictureContext>
    </BoneContext>
  )
}
