# Index catalogs (dharmx and bjarneo)

dharmx (dharmx/walls) and bjarneo (bjarneo/wallpapers) are index catalogs: each publishes one list file, its index, and the app searches it itself. Each is its own source on the Browse page, after Steam and Wallhaven. Its remote reads the index from GitHub, saves a cut-down copy (`catalog-indexes/<id>.json` in the app's data folder) and searches, filters and pages it locally. Its home view starts with All wallpapers, then the biggest categories. Browse has search, sorts (Default order, Title, Largest first) and filters for category, minimum resolution and, in bjarneo, tone and colour. Download saves the one image into the app's own folder (`downloads/<id>/<path>`), and the catalog's provider adds it to the library, where it is applied like any image (swaybg, ADR 0010). See `docs/adr/0012-index-catalogs-are-searched-in-the-app.md`.

## Sub-features

- `catalog-discover`: the home sections load on `/workshop?remote=dharmx` and `/workshop?remote=bjarneo`, starting with `All wallpapers`.
- `catalog-search`: the search box searches titles, paths, categories and tags.
- `catalog-filter-sort`: the sort button (`Default order`, ...) and `Filters` list the catalog's own options, built from its index; picking one changes the results. They last for the session.
- `catalog-download`: Download in the details panel saves the image and what the index says about it; the button becomes Apply, and the image shows in Installed with its title and tags.
- `catalog-apply`: Apply shows the image with swaybg.
- `catalog-remove`: the trash button in the Browse details panel deletes the download; the library marks it gone.
- `catalog-unreachable`: offline with no saved index, the page says `dharmx can't be reached` (or bjarneo) and tries again later. With a saved index, browsing goes on from it, and a download says the catalog can't be reached.

## How to get to it (user POV)

- Until #186 adds the provider dropdown under the Browse title: `/workshop?remote=dharmx` or `/workshop?remote=bjarneo`.
- Installed: a downloaded image, like any other wallpaper, by `dharmx` or `bjarneo`.

## Driving it with lwe

Preconditions:

- Network access to raw.githubusercontent.com, wsrv.nl (dharmx previews) and wallpapers.hel1.your-objectstorage.com (bjarneo previews and files). The first bjarneo load fetches its 35.7 MB index (4.7 MB gzipped) once; later loads read the saved copy.
- A fake `swaybg` first on `PATH` that logs its argv and `exec -a "swaybg $*" sleep 600` (see [Apply wallpaper](./wallpaper-apply.md)), so nothing draws on the desktop. Add a fake `hyprctl` answering `monitors -j` with one made-up screen such as `CAT-1`, and fake `xrandr`, `wlr-randr` and `gnome-randr` that exit 1, so the app never names a real screen.
- Launch with `PATH=<fake bin>:$PATH $LWE launch web`.

- **Home.** `$LWE drive goto "/workshop?remote=bjarneo"`, then `$LWE drive wait --text "See more"`. The snapshot has `heading "All wallpapers" [level=2]`, category headings such as `heading "Omarchy" [level=2]`, `textbox "Search bjarneo..."` and `button "Default order"`. `$RUN/config/Linux Wallpaper Engine/catalog-indexes/bjarneo.json` is about 1.2 MB.
- **Browse and filter.** `$LWE drive click --role button --name Browse --exact --within main`: 48 cards. Click `Filters`; it lists Category, Tone, Colour and Resolution. Pick `Light` (`--role button --name Light --exact`), press Escape: `Light` is highlighted on the bar, and the cards are light images. On dharmx, `Filters` lists only Category and Resolution.
- **Search.** `$LWE drive fill --role textbox --name "Search bjarneo..." --value "statue wings"`. The one card is `A Statue of a Woman with Wings and a Plant`.
- **Download.** Click the card's heading, then `$LWE drive click --role button --name Download --within aside` and `$LWE drive wait --role button --name Apply --within aside`. The details read `by bjarneo`, `Type Image`, its resolution and tags. `$RUN/config/Linux Wallpaper Engine/downloads/bjarneo` has `light/red/<file>.jpg` and `.meta/light/red/<file>.jpg.json`, and `$LWE db "SELECT id, title, author, on_disk FROM wallpapers WHERE id LIKE 'bjarneo:%'"` has a row with the index's title.
- **Apply.** Click `Apply` (`--exact --within aside`). The footer shows the title on `CAT-1`, `pgrep -af '^swaybg '` shows `swaybg --output CAT-1 --image .../downloads/bjarneo/light/red/... --mode fill`, and `screen_state` has `bjarneo:light/red/...`. Stop it from the footer.
- **dharmx.** `$LWE drive goto "/workshop?remote=dharmx"`: `All wallpapers`, then categories such as `Abstract`. A download lands in `downloads/dharmx/<category>/<file>`, fetched from raw.githubusercontent.com.
- **Remove.** Open a downloaded item on Browse and click `--css "aside button:has(svg.lucide-trash-2)"`. The button returns to `Download`, the file and its `.meta` JSON are gone, and the row's `on_disk` is 0.

## Gotchas

- The page header still says Workshop until #186.
- Filters last for the session and carry over when you switch catalogs by URL: a tone or colour filter left on from bjarneo hides every dharmx image, since dharmx's index has neither.
- dharmx previews come from wsrv.nl; if it is down, its cards show no image, but downloads still work (they come from GitHub).
- MP4 files are left out of browsing: there is no video renderer. WebP files are listed; swaybg draws them only with `webp-pixbuf-loader`, and awww always does.
- `$LWE doctor` can report `FAIL Electron main uses isolated XDG_CONFIG_HOME` when `node_modules/electron` is a bun symlink. Check `/proc/<electron pid>/environ` by hand.
- If `node_modules/electron/dist` holds only `locales`, unzip `~/.cache/electron/*/electron-v<version>-linux-x64.zip` into it and write `electron` to `node_modules/electron/path.txt`.
