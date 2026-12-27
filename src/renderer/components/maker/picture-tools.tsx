import type { ComponentProps, ReactNode } from 'react'
import type { MakerDocument, MakerPaint } from '@wallpaperx/contracts/maker'
import type { MakerChange } from '@/hooks/use-maker-editor'
import { BoneContext } from './bone-context'
import { PuppetHost } from './puppet/puppet-host'

interface PictureToolsProps {
  bones: ComponentProps<typeof BoneContext>['value']
  projectId: string
  document: MakerDocument
  change: MakerChange
  importTexture: (file: File, target?: 'texture' | MakerPaint) => Promise<string | null>
  onError: (message: string) => void
  children: ReactNode
}

/** What pictures are worked on with: bones on the canvas, and the puppet editor. */
export function PictureTools({
  bones,
  projectId,
  document,
  change,
  importTexture,
  onError,
  children,
}: PictureToolsProps) {
  return (
    <BoneContext value={bones}>
      <PuppetHost
        projectId={projectId}
        document={document}
        change={change}
        saveMask={(file) => importTexture(file, 'mask')}
        onError={onError}
      >
        {children}
      </PuppetHost>
    </BoneContext>
  )
}
