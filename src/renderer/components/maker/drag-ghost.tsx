import { MAKER_FONTS, type MakerDocument, type MakerLayer } from '@wallpaperx/contracts/maker'
import { PIXELS_PER_POINT, ROW_HEIGHT, sceneZoom } from '@/lib/maker'
import { propertyColorToHex } from '@/lib/utils'

/** What a dragged layer looks like until the preview draws it in its new place. */
export function DragGhost({ layer, document }: { layer: MakerLayer; document: MakerDocument }) {
  if (layer.kind !== 'text') return <span className="bg-primary/15 absolute inset-0" />
  const font = MAKER_FONTS.find((candidate) => candidate.value === layer.font)?.label
  const fontSize = layer.pointSize * PIXELS_PER_POINT
  const [letterSpacing, rowSpacing] = layer.spacing ?? [0, 0]
  return (
    <span
      className="absolute inset-0 flex items-center justify-center whitespace-pre"
      style={{
        // Container units of the preview, so the text scales with it as the canvas does
        fontSize: `${((fontSize * sceneZoom(document)) / document.width) * 100}cqw`,
        fontFamily: `"${font ?? 'Roboto Mono'}", ui-monospace, monospace`,
        letterSpacing: `${letterSpacing / fontSize}em`,
        lineHeight: ROW_HEIGHT + rowSpacing / fontSize,
        textAlign: layer.horizontalAlign ?? 'center',
        color: propertyColorToHex(layer.color),
        background: layer.background && propertyColorToHex(layer.background),
        textShadow: '0 1px 2px rgb(0 0 0 / 0.5)',
      }}
    >
      {layer.text}
    </span>
  )
}
