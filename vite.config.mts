import { defineConfig } from 'vite-plus'
import react from '@vitejs/plugin-react'
import { tanstackRouter } from '@tanstack/router-plugin/vite'
import tailwindcss from '@tailwindcss/vite'
import path from 'path'
import { devBackendPort } from '@wallpaperx/contracts/development'
import { licensesPlugin } from './scripts/licenses.ts'

const alias = (directory: string) => ({
  '@': path.resolve(import.meta.dirname, directory),
  '~': path.resolve(import.meta.dirname, directory),
})

// The renderer: the Electron window, the same dev server opened in a browser, and vp check/test.
// scripts/app.mjs builds main and preload with its own configs and uses this one for the renderer.
// https://vitejs.dev/config
export default defineConfig({
  // Relative asset URLs, so the packaged window can load index.html from disk
  base: './',
  plugins: [
    tanstackRouter({
      target: 'react',
      autoCodeSplitting: true,
      routesDirectory: path.resolve(import.meta.dirname, './src/renderer/routes'),
      generatedRouteTree: path.resolve(import.meta.dirname, './src/renderer/routeTree.gen.ts'),
    }),
    react(),
    tailwindcss(),
    licensesPlugin(import.meta.dirname),
  ],
  build: { outDir: '.vite/renderer/main_window' },
  server: {
    watch: { ignored: ['**/.vite/**', '**/release/**', '**/engine/**'] },
    // Browser tabs reach the dev backend in Electron main (src/main/development/gateway.ts)
    proxy: { '/api': { target: `http://127.0.0.1:${devBackendPort(process.env)}`, ws: true } },
  },
  // Found only once a picture map is asked for, which would reload the page in the middle of it
  optimizeDeps: { include: ['onnxruntime-web/wasm'] },
  resolve: { alias: alias('./src/renderer') },
  test: {
    globals: true,
    // e2e/ and bombadil/ drive the packaged app, through `bun run test:e2e` and
    // `bun run test:bombadil` only (docs/testing.md)
    // dev/re/out is ignored scratch output; a Wine prefix in it links back to the whole disk
    exclude: [
      '**/node_modules/**',
      '**/.git/**',
      'promo/**',
      '.repos/**',
      'e2e/**',
      'bombadil/**',
      'dev/re/out/**',
      'engine/**',
    ],
    // Logs of passing tests stay quiet; a failing test still prints its own (docs/testing.md)
    silent: 'passed-only',
    // Main-process code runs outside Electron in tests: `electron` is a stub whose
    // userData is the test's temporary XDG_CONFIG_HOME, and electron-store is run
    // through Vite so its own `import electron` reaches that stub
    alias: {
      electron: path.resolve(import.meta.dirname, 'test/helpers/electron.ts'),
      // The shared test machine (docs/testing.md), for tests next to the code they cover
      '#test': path.resolve(import.meta.dirname, 'test'),
      'steamworks.js': path.resolve(import.meta.dirname, 'test/helpers/steamworks.ts'),
    },
    server: { deps: { inline: ['electron-store'] } },
  },
  fmt: {
    semi: false,
    singleQuote: true,
    sortTailwindcss: {
      functions: ['clsx', 'cn', 'cva'],
    },
    sortPackageJson: true,
    ignorePatterns: [
      'promo/**',
      'node_modules/**',
      'out/**',
      'release/**',
      'engine/**',
      'coverage/**',
      'demo-video/**',
      'public/**',
      'pr-video/**',
      '.vite/**',
      '.tanstack/**',
      '.direnv/**',
      '.cache/**',
      '.agents/**',
      '.claude/**',
      '.codex/**',
      '.devin/**',
      '.repos/**',
      '.e2e/**',
      'bombadil-output/**',
      '.github/ISSUE_TEMPLATE/**',
      'docs/**',
      '.impeccable.md',
      'AGENTS.md',
      '**/*.gen.ts',
      '**/*.d.ts',
      'bun.lock',
      'flake.lock',
    ],
  },
  lint: {
    plugins: ['typescript', 'unicorn', 'oxc', 'react'],
    jsPlugins: [
      {
        name: 'local',
        specifier: './dev/oxlint/index.mjs',
      },
      {
        name: 'vite-plus',
        specifier: 'vite-plus/oxlint-plugin',
      },
    ],
    categories: {
      correctness: 'error',
      suspicious: 'warn',
    },
    ignorePatterns: [
      'promo/**',
      'node_modules/**',
      'out/**',
      'release/**',
      'engine/**',
      'coverage/**',
      'demo-video/**',
      'public/**',
      'pr-video/**',
      '.vite/**',
      '.tanstack/**',
      '.direnv/**',
      '.cache/**',
      '.agents/**',
      '.claude/**',
      '.codex/**',
      '.devin/**',
      '.repos/**',
      '.e2e/**',
      'bombadil-output/**',
      '**/*.gen.ts',
      '**/*.d.ts',
    ],
    rules: {
      'unicorn/filename-case': [
        'error',
        {
          case: 'kebabCase',
        },
      ],
      'local/no-server-deep-imports': [
        'error',
        {
          serverDirectory: 'src/main/services',
        },
      ],
      // Applies to service public files only; the rule picks them out by path
      'local/service-file-shape': 'error',
      // Effects run only at the edges (docs/adr/0015); everywhere else they are composed
      'local/effects-run-at-edges': [
        'error',
        {
          allow: [
            // Electron's callbacks: app ready, the tray, IPC and screen events
            'src/main/main.ts',
            // The one runtime, and `serviceOf` for those callbacks
            'src/main/runtime.ts',
            // Launches the RPC server on the runtime
            'src/main/rpc/server.ts',
            // The dev-only browser gateway
            'src/main/development/**',
            // Dev and build scripts
            'scripts/**',
            'dev/**',
            // Tests and their helpers
            '**/*.test.ts',
            '**/*.test.tsx',
            'test/**',
            'e2e/**',
            'bombadil/**',
          ],
        },
      ],
      'react/react-in-jsx-scope': 'off',
      'react/no-multi-comp': 'error',
      'react/set-state-in-effect': 'warn',
      'react/refs': 'warn',
      'react-hooks/exhaustive-deps': 'warn',
      'react/incompatible-library': 'off',
      'react/capitalized-calls': 'off',
      'react/exhaustive-effect-dependencies': 'off',
      'react/no-children-prop': 'warn',
      'vite-plus/prefer-vite-plus-imports': 'error',
    },
    overrides: [
      {
        // Every scrollbar uses the scrollbar-styled utility from src/renderer/styles/global.css, and
        // no text is a faded theme colour
        files: ['src/renderer/**'],
        rules: {
          'local/readable-text-colors': 'error',
          'local/scrollbar-styled-only': 'error',
        },
      },
      {
        // steamworks.js declares UGCQueryType and UGCType as ambient const enums, which
        // isolatedModules can't reference, so the Steam query calls pass their numeric values
        files: ['src/main/services/remotes/steam/steam.ts'],
        rules: {
          'typescript/no-unsafe-enum-assignment': 'off',
        },
      },
      {
        files: ['src/renderer/components/ui/**'],
        rules: {
          'react/no-multi-comp': 'off',
        },
      },
      {
        // The dev-only design page: its five page files are shared with other projects (the
        // design-page skill), so they are exempted here rather than rewritten
        files: ['src/renderer/design/**'],
        rules: {
          'react/no-multi-comp': 'off',
          'local/readable-text-colors': 'off',
          'local/scrollbar-styled-only': 'off',
        },
      },
    ],
    options: {
      typeAware: true,
      typeCheck: true,
    },
  },
})
