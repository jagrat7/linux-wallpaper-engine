import noServerDeepImports from './rules/no-server-deep-imports.mjs'
import scrollbarStyledOnly from './rules/scrollbar-styled-only.mjs'
import serviceFileShape from './rules/service-file-shape.mjs'

export default {
  meta: { name: 'local' },
  rules: {
    'no-server-deep-imports': noServerDeepImports,
    'scrollbar-styled-only': scrollbarStyledOnly,
    'service-file-shape': serviceFileShape,
  },
}
