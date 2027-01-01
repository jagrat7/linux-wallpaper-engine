// The theme's text colours are only just readable enough on the surfaces they sit on
// (src/renderer/lib/readable-theme.ts), so fading one makes it unreadable in some theme
const FADED =
  /(?:^|[\s:'"`!])((?:text-(?:foreground|muted-foreground|primary|destructive|success|warning|(?:card|popover|primary|secondary|accent|destructive)-foreground)|(?:fill|stroke)-(?:muted-)?foreground)\/[\w[(.%)\]]+)/g

export default {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      faded:
        "'{{className}}' fades a text colour below the contrast it was corrected for. Use text-muted-foreground for quiet text.",
    },
  },
  create(context) {
    const check = (node, text) => {
      if (typeof text !== 'string' || !text.includes('/')) return
      for (const [, className] of text.matchAll(FADED))
        context.report({ node, messageId: 'faded', data: { className } })
    }
    return {
      Literal: (node) => check(node, node.value),
      TemplateElement: (node) => check(node, node.value.cooked ?? node.value.raw),
    }
  },
}
