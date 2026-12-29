import { useState } from 'react'
import { useAtomSet } from '@effect/atom-react'
import { rpcMutation } from '@/lib/rpc'
import { propertyTextPieces, type PropertyTextPiece } from '@/lib/property-text'
import { cn } from '@/lib/utils'
import { LinkDialog } from './link-dialog'

const openExternalAtom = rpcMutation('window.openExternal')

const pieceClass = ({ bold, italic, struck }: PropertyTextPiece) =>
  cn(bold && 'font-semibold', italic && 'italic', struck && 'line-through')

/**
 * Words from a wallpaper's settings with their Markdown applied, shown as text and never as HTML.
 * A link says where it leads before it opens.
 */
export function PropertyText({ text }: { text: string }) {
  const [url, setUrl] = useState<string | null>(null)
  const openExternal = useAtomSet(openExternalAtom)
  return (
    <>
      {propertyTextPieces(text).map((piece, index) =>
        piece.url ? (
          <button
            key={index}
            type="button"
            className={cn('text-primary underline underline-offset-2', pieceClass(piece))}
            onClick={() => setUrl(piece.url ?? null)}
          >
            {piece.text}
          </button>
        ) : (
          <span key={index} className={pieceClass(piece)}>
            {piece.text}
          </span>
        ),
      )}
      <LinkDialog
        url={url}
        onClose={() => setUrl(null)}
        onOpen={(link) => openExternal({ url: link })}
      />
    </>
  )
}
