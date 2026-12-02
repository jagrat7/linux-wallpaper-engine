# Git repositories

The Browse page shows the wallpapers in git repositories of wallpapers, dharmx/walls and bjarneo/wallpapers by default, without cloning them. The git remote reads the index each repository ships, saves a cut-down copy (`git-indexes/` in the app's data folder) and searches, filters and pages it locally. Its home view has one section per repository, then the biggest categories. Browse has search, sorts (Repository order, Title, Largest first) and filters for repository, category, tone, colour and minimum resolution. Download saves the one image into the app's own folder (`downloads/git/<owner>/<name>/<path>`), and the git provider adds it to the library, where it is applied like any image (swaybg, ADR 0010). See `docs/adr/0012-git-repositories-browse-their-index.md`.

## Sub-features

- `git-discover`: the home sections load on `/workshop?remote=git`, starting with `dharmx/walls` and `bjarneo/wallpapers`.
- `git-search`: `Search Git repositories...` searches titles, paths, categories and tags of every repository.
- `git-filter-sort`: the sort button (`Repository order`, ...) and `Filters` list Git's own options, built from the indexes; picking one changes the results. They last for the session.
- `git-download`: Download in the details panel saves the image and what the index says about it; the button becomes Apply, and the image shows in Installed with its title and tags.
- `git-apply`: Apply shows the image with swaybg.
- `git-remove`: the trash button in the Browse details panel deletes the download; the library marks it gone.
- `git-repositories`: `provider.mutate({ provider: 'git', action: { kind: 'add-repository' | 'remove-repository', slug } })` changes the list (`gitRepositories` in settings). No UI yet; #186's Settings → Providers row gets one.
- `git-unreachable`: offline, the page says `GitHub can't be reached` and tries again later.

## How to get to it (user POV)

- Until #186 adds the provider dropdown under the Browse title: `/workshop?remote=git`.
- Installed: a downloaded git image, like any other wallpaper.

## Driving it with lwe

Preconditions:

- Network access to raw.githubusercontent.com, wsrv.nl (dharmx previews) and wallpapers.hel1.your-objectstorage.com (bjarneo previews and files). The first load fetches bjarneo's 34 MB index (4.7 MB gzipped) once; later loads read the saved copy.
- A fake `swaybg` first on `PATH` that logs its argv and `exec -a "swaybg $*" sleep 600` (see [Apply wallpaper](./wallpaper-apply.md)), so nothing draws on the desktop. Add a fake `hyprctl` answering `monitors -j` with one made-up screen such as `GIT-1`, and fake `xrandr`, `wlr-randr` and `gnome-randr` that exit 1, so the app never names a real screen.
- Launch with `PATH=<fake bin>:$PATH $LWE launch web`.

- **Home.** `$LWE drive goto "/workshop?remote=git"`, then `$LWE drive wait --text "See more"`. The snapshot has `heading "dharmx/walls" [level=2]`, `heading "bjarneo/wallpapers" [level=2]`, `textbox "Search Git repositories..."` and `button "Repository order"`. `$RUN/config/Linux Wallpaper Engine/git-indexes/` holds `dharmx__walls.json` and `bjarneo__wallpapers.json` (about 0.3 MB and 1.2 MB).
- **Browse and filter.** `$LWE drive click --role button --name Browse --exact --within main`: 48 cards. Click `Filters`; it lists Repository, Category, Tone, Colour and Resolution. Pick `Light` (`--role menuitem --name Light --exact`), press Escape: the button reads `1 Filters`, and the cards are light bjarneo images. Clear it again before searching dharmx, which has no tones.
- **Search.** `$LWE drive fill --role textbox --name "Search Git repositories..." --value "statue wings"`. The one card is `A Statue of a Woman with Wings and a Plant`.
- **Download.** Click the card's heading, then `$LWE drive click --role button --name Download --within aside` and `$LWE drive wait --role button --name Apply --within aside`. The details read `by bjarneo/wallpapers`, `Type Image`, its resolution and tags. `$RUN/config/Linux Wallpaper Engine/downloads/git` has `bjarneo/wallpapers/light/red/<file>.jpg` and `.meta/bjarneo/wallpapers/light/red/<file>.jpg.json`, and `$LWE db "SELECT id, title, author, on_disk FROM wallpapers WHERE id LIKE 'git:%'"` has a row with the index's title.
- **Apply.** Click `Apply` (`--exact --within aside`). The footer shows the title on `GIT-1`, `pgrep -af '^swaybg '` shows `swaybg --output GIT-1 --image .../downloads/git/bjarneo/wallpapers/... --mode fill`, and `screen_state` has `git:bjarneo/wallpapers/...`. Stop it from the footer.
- **Remove.** Open a downloaded item on Browse and click `--css "aside button:has(svg.lucide-trash-2)"`. The button returns to `Download`, the file and its `.meta` JSON are gone, and the row's `on_disk` is 0.

## Gotchas

- The page header still says Workshop until #186.
- Filters last for the session and apply to every repository: a tone or colour filter hides all of dharmx/walls, whose index has neither.
- dharmx previews come from wsrv.nl; if it is down, its cards show no image, but downloads still work (they come from GitHub).
- MP4 and WebP files are left out of browsing: there is no video renderer, and swaybg cannot read WebP without an extra loader.
- `$LWE doctor` can report `FAIL Electron main uses isolated XDG_CONFIG_HOME` when `node_modules/electron` is a bun symlink. Check `/proc/<electron pid>/environ` by hand.
- If `node_modules/electron/dist` holds only `locales`, unzip `~/.cache/electron/*/electron-v<version>-linux-x64.zip` into it and write `electron` to `node_modules/electron/path.txt`.
