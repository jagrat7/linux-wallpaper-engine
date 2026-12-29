import { expect, it } from 'vite-plus/test'
import type { ScriptConsole } from '@wallpaperx/contracts/maker'
import { collectScriptOutput } from './maker-scripts'

it('lists each shader error once, without what the compiler adds as it gives up', () => {
  const output: ScriptConsole = { errors: {}, logs: [], properties: {}, shaders: [] }
  const frag = 'shaders/effects/glow.frag'
  for (const line of [
    `ShaderError [${frag}:14]: 'bnd' : undeclared identifier `,
    `ShaderError [${frag}:14]: '' : compilation terminated `,
    `ShaderError [${frag}:14]: '' : missing #endif `,
    `ShaderError [${frag}:14]: 'bnd' : undeclared identifier `,
    'ShaderError [shaders/effects/other]: Program Linking Failed',
  ])
    collectScriptOutput(output, line)
  expect(output.shaders).toEqual([
    { file: frag, line: 14, message: 'bnd: undeclared identifier ' },
    { file: 'shaders/effects/other', message: 'Program Linking Failed' },
  ])
})
