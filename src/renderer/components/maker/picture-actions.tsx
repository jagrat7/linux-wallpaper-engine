import { useContext } from 'react'
import { Loader2, RefreshCw, Scissors } from 'lucide-react'
import type { MakerLayer } from '@wallpaperx/contracts/maker'
import { Button } from '@/components/ui/button'
import { PictureContext } from './picture-context'

/** Cuts a picture up, and brings over what changed in the Photoshop file it came from. */
export function PictureActions({ layer }: { layer: MakerLayer }) {
  const { cutOut, opening, update } = useContext(PictureContext)
  if (layer.kind !== 'image' || !layer.texture || layer.animated || layer.video) return null
  const { photoshop, puppet, skeleton } = layer
  return (
    <div className="flex flex-wrap gap-1">
      {!puppet && !skeleton && (
        <Button size="xs" variant="ghost" disabled={opening} onClick={() => cutOut(layer.id)}>
          {opening ? <Loader2 className="animate-spin" /> : <Scissors />}
          Cut up
        </Button>
      )}
      {photoshop && (
        <Button
          size="xs"
          variant="ghost"
          title={photoshop.path}
          onClick={() => update(layer.id, photoshop)}
        >
          <RefreshCw />
          Update from Photoshop file
        </Button>
      )}
    </div>
  )
}
