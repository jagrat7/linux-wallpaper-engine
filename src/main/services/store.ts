import { Context, Effect, Layer } from 'effect'
import Store from 'electron-store'
import { DEFAULT_SETTINGS, type AppSettings } from '@wallpaperx/contracts/app'

// What each screen shows used to live in `active-wallpapers.json`. It moved to
// the database's `screen_state` (docs/adr/0005-sqlite-through-effect-sql.md),
// which imports the old file once and never writes it

/** The app's electron-store files. Each is opened when the layer is built. */
export class StoreService extends Context.Service<
  StoreService,
  {
    /** The user's settings, in `settings.json`, filled from `DEFAULT_SETTINGS`. */
    readonly settings: Store<AppSettings>
  }
>()('wallpaperx/StoreService') {
  static readonly layer = Layer.effect(
    StoreService,
    Effect.sync(() =>
      StoreService.of({
        settings: new Store<AppSettings>({ name: 'settings', defaults: DEFAULT_SETTINGS }),
      }),
    ),
  )
}
