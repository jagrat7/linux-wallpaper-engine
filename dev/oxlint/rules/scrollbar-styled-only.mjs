const DEFAULT_ALLOW = ['scrollbar-styled']

/** Splits `md:hover:[&::x]:scrollbar-thin` into its variants and its utility, ignoring `:` inside brackets. */
const splitVariants = (token) => {
  const parts = []
  let depth = 0
  let start = 0
  for (let i = 0; i < token.length; i++) {
    const char = token[i]
    if (char === '[') depth++
    else if (char === ']') depth--
    else if (char === ':' && depth === 0) {
      parts.push(token.slice(start, i))
      start = i + 1
    }
  }
  parts.push(token.slice(start))
  return parts
}

/** Scrollbar styling written any way other than an allowed utility, e.g. `scrollbar-thin` or `[scrollbar-width:thin]`. */
const isScrollbarClass = (token, allow) => {
  const parts = splitVariants(token)
  const utility = parts.at(-1).replace(/^!|!$/g, '')
  if (allow.includes(utility)) return false
  return (
    /^-?scrollbar-(?:[\w[(]|$)/.test(utility) ||
    /^\[-?(?:webkit-)?scrollbar-/.test(utility) ||
    parts.some((part) => part.includes('::-webkit-scrollbar'))
  )
}

/** A class that lets an element scroll, e.g. `overflow-y-auto` or `md:overflow-scroll`. */
const scrolls = (token) =>
  /^!?overflow-(?:[xy]-)?(?:auto|scroll)!?$/.test(splitVariants(token).at(-1))

/** Whether any class in the list is an allowed scrollbar utility, under any variant. */
const styled = (tokens, allow) =>
  tokens.some((token) => allow.includes(splitVariants(token).at(-1).replace(/^!|!$/g, '')))

export default {
  meta: {
    type: 'problem',
    schema: [
      {
        type: 'object',
        properties: {
          allow: { type: 'array', items: { type: 'string' } },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      useScrollbarStyled:
        "Use the scrollbar-styled utility instead of '{{className}}', so every scrollbar looks the same.",
      styleScroller:
        "Add the scrollbar-styled utility next to '{{className}}', so this scrollbar looks like every other one.",
    },
  },
  create(context) {
    const allow = context.options[0]?.allow ?? DEFAULT_ALLOW

    const check = (node, text) => {
      if (typeof text !== 'string' || !text.includes('scrollbar')) return
      for (const token of text.split(/\s+/)) {
        if (token && isScrollbarClass(token, allow)) {
          context.report({ node, messageId: 'useScrollbarStyled', data: { className: token } })
        }
      }
    }

    // A class list that scrolls has to style its scrollbar too; a template literal's parts are
    // read as one list, so `scrollbar-styled ${extra} overflow-auto` passes
    const checkScroller = (node, text) => {
      if (typeof text !== 'string' || !text.includes('overflow-')) return
      const tokens = text.split(/\s+/).filter(Boolean)
      const scroller = tokens.find(scrolls)
      if (scroller && !styled(tokens, allow)) {
        context.report({ node, messageId: 'styleScroller', data: { className: scroller } })
      }
    }

    return {
      Literal(node) {
        check(node, node.value)
        checkScroller(node, node.value)
      },
      TemplateLiteral(node) {
        checkScroller(
          node,
          node.quasis.map((quasi) => quasi.value.cooked ?? quasi.value.raw).join(' '),
        )
      },
      TemplateElement(node) {
        check(node, node.value.cooked ?? node.value.raw)
      },
    }
  },
}
