// The words in a wallpaper's settings are somebody else's. They may hold the little Markdown that
// Wallpaper Engine reads, and older ones hold HTML. Both become plain pieces of text here, which
// React then shows as text: no HTML of theirs is ever rendered.

export interface PropertyTextPiece {
  text: string
  bold?: boolean
  italic?: boolean
  struck?: boolean
  /** Where a link leads, already checked by `safePropertyUrl`. */
  url?: string
}

const MARKDOWN =
  /\\([\\*~[\]()])|\[([^[\]\r\n]+)\]\(([^)\r\n]+)\)|\*\*([^*\r\n]+)\*\*|\*([^*\r\n]+)\*|~~([^~\r\n]+)~~/g

const ENTITIES: Record<string, string> = {
  nbsp: '\u00a0',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  '#39': "'",
}

const MAIL = /^[a-zA-Z0-9!$&'*+_=~-]+(\.[a-zA-Z0-9!$&'*+_=~-]+)*@[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)+$/

/** The address a wallpaper's link may open: a web page, one mail recipient or a Workshop item. */
export function safePropertyUrl(source: string): string | undefined {
  const text = source.trim()
  const address = /^www\./i.test(text) ? `https://${text}` : text
  if (!URL.canParse(address)) return undefined
  const url = new URL(address)
  if (url.username || url.password) return undefined
  const { protocol, hostname, pathname, search, hash } = url
  const allowed =
    protocol === 'https:' || protocol === 'http:'
      ? hostname !== ''
      : protocol === 'mailto:'
        ? !search && !hash && MAIL.test(pathname)
        : protocol === 'steam:' &&
          hostname === 'url' &&
          !search &&
          !hash &&
          /^\/CommunityFilePage\/\d+\/?$/.test(pathname)
  return allowed ? url.href : undefined
}

/** Text without the HTML older wallpapers have in it: its line breaks stay and its tags go. */
export const plainPropertyText = (text: string): string =>
  text
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/?[a-z][^<>]*>/gi, '')
    .replace(/&(nbsp|amp|lt|gt|quot|#39);/gi, (entity, name: string) => ENTITIES[name] ?? entity)
    .trim()

/** The words alone, for where a link or a style cannot go. */
export const propertyWords = (text: string): string =>
  propertyTextPieces(text)
    .map((piece) => piece.text)
    .join('')

/** Splits Markdown into pieces: `**bold**`, `*italic*`, `~~struck~~`, `[links](https://...)` and `\*`. */
export function propertyTextPieces(
  text: string,
  style: Omit<PropertyTextPiece, 'text'> = {},
): PropertyTextPiece[] {
  const pieces: PropertyTextPiece[] = []
  const add = (piece: string) => {
    if (piece) pieces.push({ text: piece, ...style })
  }
  let end = 0
  for (const match of text.matchAll(MARKDOWN)) {
    const [whole, escaped, label, address, bold, italic, struck] = match
    add(text.slice(end, match.index))
    end = match.index + whole.length
    const url = address && safePropertyUrl(address)
    if (escaped) add(escaped)
    else if (label)
      if (url) pieces.push(...propertyTextPieces(label, { ...style, url }))
      else add(whole)
    else if (bold) pieces.push(...propertyTextPieces(bold, { ...style, bold: true }))
    else if (italic) pieces.push(...propertyTextPieces(italic, { ...style, italic: true }))
    else pieces.push(...propertyTextPieces(struck, { ...style, struck: true }))
  }
  add(text.slice(end))
  return pieces
}
