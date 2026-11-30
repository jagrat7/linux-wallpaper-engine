import Store from 'electron-store'
import { DEFAULT_SETTINGS, type AppSettings } from '@wallpaperx/contracts/app'

// What each screen shows used to live in `active-wallpapers.json`. It moved to
// the database's `screen_state` (docs/adr/0005-sqlite-through-effect-sql.md),
// which imports the old file once and never writes it

/** The app's electron-store files. */
export const storeService = {
  /** The user's settings, in `settings.json`, filled from `DEFAULT_SETTINGS`. */
  settings: new Store<AppSettings>({
    name: 'settings',
    defaults: DEFAULT_SETTINGS,
  }),
}
