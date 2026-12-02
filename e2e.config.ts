import type { E2EConfig } from 'e2e'
import { electron } from '@e2e-dev/electron'
import { github } from '@e2e-dev/github'

// The packaged app's core paths, end to end (docs/testing.md, layer 2). Run
// `bun run package` first; the distro tests point LWE_E2E_EXECUTABLE at the
// installed binary instead. No step asks a model: every test uses locators and `expect`.
const key = process.env.LWE_E2E_KEY

/** The app under test, relative to the project root. */
export const executablePath =
  process.env.LWE_E2E_EXECUTABLE ?? 'release/linux-unpacked/linux-wallpaper-engine'

export default {
  tests: 'e2e/**/*.e2e.ts',
  // One app at a time: tests share the X display, and each one's window takes focus
  workers: 1,
  output: process.env.LWE_E2E_OUTPUT ?? '.e2e',
  reporters: [
    'list',
    'junit',
    ...(process.env.GITHUB_ACTIONS ? [github(key === undefined ? {} : { key })] : []),
  ],
  targets: [
    {
      name: 'electron',
      engine: electron({ executablePath }),
      // X11 everywhere: CI runs under Xvfb, and the fake monitors come from `xrandr`
      app: { launchArguments: ['--lang=en-US', '--ozone-platform=x11'] },
    },
  ],
} satisfies E2EConfig
