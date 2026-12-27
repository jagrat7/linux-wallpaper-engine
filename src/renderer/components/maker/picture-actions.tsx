import { useContext } from 'react'
import { RefreshCw } from 'lucide-react'
import type { MakerLayer } from '@wallpaperx/contracts/maker'
import { Button } from '@/components/ui/button'
import { PictureContext } from './picture-context'

/** Brings over what changed in the Photoshop file a picture came from. */
export function PictureActions({ layer }: { layer: MakerLayer }) {
  const { update } = useContext(PictureContext)
  if (layer.kind !== 'image' || !layer.photoshop) return null
  const { id, photoshop } = layer
  return (
    <Button size="xs" variant="ghost" title={photoshop.path} onClick={() => update(id, photoshop)}>
      <RefreshCw />
      Update from Photoshop file
    </Button>
  )
}
