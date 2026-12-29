import { use } from 'react'
import { Loader2, PersonStanding } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { PuppetContext } from './puppet-host'

/** Opens the puppet editor on a picture. */
export function PuppetButton({ layerId, label }: { layerId: number; label: string }) {
  const { open, opening } = use(PuppetContext)
  return (
    <Button size="xs" variant="ghost" disabled={opening} onClick={() => open(layerId)}>
      {opening ? <Loader2 className="animate-spin" /> : <PersonStanding />}
      {label}
    </Button>
  )
}
