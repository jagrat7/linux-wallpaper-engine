import { builtinModules, createRequire } from 'node:module'
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { spawn } from 'node:child_process'
import { build } from 'vite-plus'

const root = path.resolve(import.meta.dirname, '../..')
const output = await fs.mkdtemp(path.join(os.tmpdir(), 'lwe-maker-verify-'))
const assets =
  process.argv[2] ??
  path.join(os.homedir(), '.local/share/Steam/steamapps/common/wallpaper_engine/assets')
await fs.access(assets)
await fs.mkdir(path.join(output, 'install'))
await fs.symlink(path.resolve(assets), path.join(output, 'install/assets'))
await build({
  configFile: false,
  root,
  resolve: {
    alias: { '@': path.join(root, 'src/main'), '~': path.join(root, 'src/main') },
    dedupe: ['ajv'],
    conditions: ['node'],
    mainFields: ['module', 'jsnext:main', 'jsnext'],
  },
  build: {
    outDir: '.vite/maker-verify',
    copyPublicDir: false,
    lib: { entry: 'dev/maker/verify.ts', formats: ['cjs'], fileName: () => 'verify.cjs' },
    rollupOptions: {
      external: [
        'electron',
        'steamworks.js',
        'node:sqlite',
        ...builtinModules.flatMap((name) => [name, `node:${name}`]),
      ],
    },
  },
})
const require = createRequire(import.meta.url)
const childEnv = {
  ...process.env,
  XDG_CONFIG_HOME: path.join(output, 'config'),
  XDG_DATA_HOME: path.join(output, 'data'),
  LWE_MAKER_VERIFY_DIR: output,
}
delete childEnv.ELECTRON_RUN_AS_NODE
const child = spawn(
  require('electron'),
  [
    '--ozone-platform=x11',
    `--user-data-dir=${output}/config/app`,
    path.join(root, '.vite/maker-verify/verify.cjs'),
  ],
  {
    cwd: root,
    stdio: 'inherit',
    env: childEnv,
  },
)
child.on('error', (error) => {
  console.error(error)
  process.exitCode = 1
})
child.on('exit', (code) => {
  console.log(`Evidence: ${output}`)
  process.exitCode = code ?? 1
})
