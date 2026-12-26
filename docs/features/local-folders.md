# Local folders

Users add folders of images from disk, and every image in them, and in the folders below them, shows in the Installed library beside the Steam wallpapers. The images are read where they are; nothing is copied. Applying one shows it with swaybg. Removing the folder takes its images out of the library and leaves the files alone.

## Sub-features

- `local-add`: Settings → Providers → Local folders → `Configure` → `Add folder` opens the system folder picker (`window.chooseFolder`) and adds what you pick. Through `provider.mutate`, a file path adds the folder it is in, and a path with nothing there is refused with `Nothing is at <path>`, shown under the list.
- `local-list`: the folder's `.jpg`, `.jpeg`, `.png`, `.bmp` and `.gif` files show in Installed as cards titled by file name, with Type `Image` and author the folder's name. Other files and dot-folders are skipped.
- `local-watch`: an image added to or deleted from a folder shows up or goes without Refresh.
- `local-apply`: Apply on an image runs `swaybg --output <screen> --image <file> --mode fill`. See `docs/features/wallpaper-apply.md` (`apply-image`).
- `local-remove`: the `Remove <path>` button next to a folder in Configure takes its images out of Installed.

## How to get to it (user POV)

- Bottom bar `Settings` → Providers → Local folders → `Configure` (or `#/settings?configure=local`).
- The images then appear under bottom bar `Installed`.

## Driving it with lwe

Preconditions:

- A temporary `HOME` holding a folder of test images, such as `$H/Pictures/walls/ocean-blue.png`, and a bin folder first on `PATH` with a fake `swaybg` (`echo "$*" >> log; exec -a "swaybg $*" sleep 600`), a fake `hyprctl` that prints one monitor (`[{"name":"FAKE-1","width":1920,"height":1080,"focused":true}]`) and a `wlr-randr` that exits 1. Launch with `HOME=$H PATH=$BIN:$PATH $LWE launch web`.
- `$LWE store settings` shows `"localFolders": []`.

- **Add.** Run `$LWE drive goto "/settings?configure=local"`. The headless run cannot drive the native folder picker, so call what the button calls once a folder is picked: `$LWE drive eval "import('/src/renderer/lib/rpc.ts').then(m => new Promise(resolve => { const add = m.rpcMutation('provider.mutate', { invalidates: ['settings.get'] }); const stop = m.registry.subscribe(add, r => { if (r._tag !== 'Initial' && !r.waiting) { stop(); resolve(JSON.stringify(r._tag === 'Success' ? r.value : String(r.cause))) } }); m.registry.set(add, { provider: 'local', action: { kind: 'add-folder', path: '~/Pictures/walls/ocean-blue.png' } }) }))"`. The dialog lists `$H/Pictures/walls` with a `Remove $H/Pictures/walls` button, and `$LWE store settings` shows it in `localFolders`.
- **List.** Run `$LWE drive click --role button --name Installed --exact` and `$LWE drive wait --role heading --name "ocean-blue" --exact`. Every image in the folder and below it is a card. `$LWE db "SELECT id, kind, type, on_disk FROM wallpapers WHERE provider = 'local'"` shows `local:<absolute path>|image|image|1` for each.
- **Watch.** Copy an image into the folder as `added-later.png`. `$LWE drive wait --role heading --name "added-later" --exact` passes without pressing Refresh.
- **Apply.** Click the `ocean-blue` card, then `$LWE drive click --role button --name Apply --exact --within aside`. The footer shows `ocean-blue`, `pgrep -af '^swaybg '` shows `swaybg --output FAKE-1 --image <file> --mode fill`, and `$LWE db "SELECT screen, wallpaper_id FROM screen_state"` has `FAKE-1|local:<file>`. Stop it with `Stop wallpaper`.
- **Remove.** In Local folders' Configure, `$LWE drive click --role button --name "Remove $H/Pictures/walls"`. `localFolders` is `[]`, the cards go from Installed, the rows turn `on_disk` 0, and the files are still in the folder.
- **Proof.** ARIA snapshots of the dialog and `main` before and after each step, screenshots, and the `db`, `store` and `pgrep` output.

## Gotchas

- **Never apply without a fake `swaybg` first on `PATH`.** The real one draws on the real screen.
- `$LWE doctor` reports `FAIL Electron main uses isolated XDG_CONFIG_HOME` when `node_modules/electron` is bun's symlink: its argv[0] check wants the unresolved path. Check `/proc/<pid>/environ` of the Electron main process instead.
- Never click `Add folder` in a headless run: Electron opens the folder picker on the real desktop. Relative paths are refused by `add-folder`; use `~` or `/`. A folder whose name ends in a space is added through a file in it.
- Swaybg missing turns Configure into Install, so install it (with the fakes) before opening Configure.
- The default age-rating filter does not hide images: they have no rating.
