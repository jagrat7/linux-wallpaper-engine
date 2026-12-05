import path from 'node:path'
import { RuleTester } from 'vite-plus/lint/plugins-dev'
import { describe, it } from 'vite-plus/test'
import noServerDeepImports from './no-server-deep-imports.mjs'

RuleTester.describe = describe
RuleTester.it = it

const tester = new RuleTester({ languageOptions: { parserOptions: { lang: 'ts' } } })
const filename = (file) => path.join(process.cwd(), file)
const options = [
  {
    serverDirectory: 'src/main/services',
  },
]

tester.run('no-server-deep-imports', noServerDeepImports, {
  valid: [
    {
      filename: filename('src/main/rpc/routes/wallpaper.ts'),
      options,
      code: "import { readLibrary } from '../../services/providers/provider'",
    },
    {
      filename: filename('src/main/services/providers/provider.ts'),
      options,
      code: "import { savedWallpapers } from './provider.sql'",
    },
    {
      filename: filename('src/main/services/providers/provider.ts'),
      options,
      code: "import { sortByTitle } from './provider.utils'",
    },
    {
      filename: filename('src/renderer/routes/workshop.tsx'),
      options,
      code: "import { WorkshopToolbar } from '@/components/workshop/workshop-toolbar'",
    },
    {
      filename: filename('src/main/rpc/routes/wallpaper.test.ts'),
      options,
      code: "vi.mock('../../services/providers/provider')",
    },
    {
      filename: filename('src/main/rpc/routes/workshop.ts'),
      options,
      code: "import { settingsService } from '../../services/settings'",
    },
    {
      filename: filename('src/main/rpc/routes/playlist.ts'),
      options,
      code: "import { playlistService } from '../../services/playlists/playlist'",
    },
  ],
  invalid: [
    {
      filename: filename('src/main/rpc/routes/wallpaper.ts'),
      options,
      code: "import { sortByTitle } from '../../services/providers/provider.utils'",
      errors: [{ messageId: 'deepImport' }],
    },
    {
      filename: filename('src/main/services/compatibility.ts'),
      options,
      code: "export { savedWallpapers } from './providers/provider.sql'",
      errors: [{ messageId: 'deepImport' }],
    },
    {
      filename: filename('src/main/services/playlists/playlist-runner.ts'),
      options,
      code: "import { sortByTitle } from '../providers/provider.utils'",
      errors: [{ messageId: 'deepImport' }],
    },
    {
      filename: filename('src/main/rpc/routes/workshop.ts'),
      options,
      code: "import { isWorkshopConnectionError } from '../../services/workshop/workshop.errors'",
      errors: [{ messageId: 'deepImport' }],
    },
    {
      filename: filename('src/main/main.ts'),
      options,
      code: "import { electronTheme } from './services/system-theme/system-theme.utils'",
      errors: [{ messageId: 'deepImport' }],
    },
    {
      filename: filename('src/main/rpc/routes/wallpaper.ts'),
      options,
      code: "export type { SavedWallpaper } from '../../services/providers/provider.sql'",
      errors: [{ messageId: 'deepImport' }],
    },
    {
      filename: filename('src/main/rpc/routes/wallpaper.ts'),
      options,
      code: "const service = import('../../services/providers/provider.sql')",
      errors: [{ messageId: 'deepImport' }],
    },
    {
      filename: filename('src/main/rpc/routes/wallpaper.ts'),
      options,
      code: "type Service = import('../../services/providers/provider.sql').SavedWallpaper",
      errors: [{ messageId: 'deepImport' }],
    },
    {
      filename: filename('src/main/rpc/routes/wallpaper.test.ts'),
      options,
      code: "vi.mock('../../services/providers/provider.sql')",
      errors: [{ messageId: 'deepImport' }],
    },
    {
      filename: filename('src/main/rpc/routes/wallpaper.test.ts'),
      options,
      code: "require('../../services/providers/provider.sql')",
      errors: [{ messageId: 'deepImport' }],
    },
  ],
})
