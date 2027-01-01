import { RuleTester } from 'vite-plus/lint/plugins-dev'
import { describe, it } from 'vite-plus/test'
import readableTextColors from './readable-text-colors.mjs'

RuleTester.describe = describe
RuleTester.it = it

const tester = new RuleTester({
  languageOptions: { parserOptions: { lang: 'tsx' } },
})
const faded = (className) => ({ messageId: 'faded', data: { className } })

tester.run('readable-text-colors', readableTextColors, {
  valid: [
    { code: '<div className="text-muted-foreground hover:text-foreground" />' },
    { code: '<div className="bg-foreground/10 border-primary/30 text-sm/relaxed" />' },
    { code: '<div className="text-white/80" />' },
  ],
  invalid: [
    {
      code: '<div className="p-2 text-foreground/80" />',
      errors: [faded('text-foreground/80')],
    },
    {
      code: '<path className="stroke-foreground/45" />',
      errors: [faded('stroke-foreground/45')],
    },
    {
      code: "cn('hover:text-destructive/80', on && 'placeholder:text-muted-foreground/60')",
      errors: [faded('text-destructive/80'), faded('text-muted-foreground/60')],
    },
    {
      code: '<div className={`text-primary/[0.5] ${extra}`} />',
      errors: [faded('text-primary/[0.5]')],
    },
  ],
})
