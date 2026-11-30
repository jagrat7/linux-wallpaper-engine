import Store from 'electron-store'
import { DEFAULT_SETTINGS, type AppSettings } from '../../shared/contracts/app'

// What each screen shows used to live in `active-wallpapers.json`. It moved to
// the database's `screen_state` (docs/adr/0005-sqlite-through-effect-sql.md),
// which imports the old file once and never writes it

class StoreService {
  private static instance: StoreService | null = null

  readonly settings: Store<AppSettings>

  private constructor() {
    this.settings = new Store<AppSettings>({
      name: 'settings',
      defaults: DEFAULT_SETTINGS,
    })
  }

  static getInstance(): StoreService {
    if (!StoreService.instance) {
      StoreService.instance = new StoreService()
    }
    return StoreService.instance
  }
}

export const storeService = StoreService.getInstance()
