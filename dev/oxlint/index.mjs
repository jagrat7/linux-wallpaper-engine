import effectsRunAtEdges from './rules/effects-run-at-edges.mjs'
import noServerDeepImports from './rules/no-server-deep-imports.mjs'
import readableTextColors from './rules/readable-text-colors.mjs'
import scrollbarStyledOnly from './rules/scrollbar-styled-only.mjs'
import serviceFileShape from './rules/service-file-shape.mjs'

export default {
  meta: { name: 'local' },
  rules: {
    'effects-run-at-edges': effectsRunAtEdges,
    'no-server-deep-imports': noServerDeepImports,
    'readable-text-colors': readableTextColors,
    'scrollbar-styled-only': scrollbarStyledOnly,
    'service-file-shape': serviceFileShape,
  },
}
