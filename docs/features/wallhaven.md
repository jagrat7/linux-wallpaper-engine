# Wallhaven

The Browse page shows Wallhaven's SFW wallpapers, from the public API with no key. Its home view has Top this month, Latest and Random first, then sections such as Nature and Space. Browse has search, the sorts Wallhaven offers (Top list, Latest, Random, Relevance, Most viewed, Most favourited) and filters for category, minimum resolution, aspect ratio and colour. Download saves the image into the app's own folder (`downloads/wallhaven` in the app's data folder), and the Wallhaven provider adds it to the library, where it is applied like any image (swaybg, ADR 0010).

## Sub-features

- `wallhaven-discover`: the home sections load on `/workshop?remote=wallhaven`.
- `wallhaven-search`: `Search Wallhaven...` searches Wallhaven.
- `wallhaven-filter-sort`: the sort button (`Top list`, ...) and the filter bar list Wallhaven's own options, with its colours as a strip; picking one changes the results. They last for the session.
- `wallhaven-download`: Download in the details panel saves the image and its details; the button becomes Apply, and the image shows in Installed with its tags and uploader.
- `wallhaven-apply`: Apply shows the image with swaybg.
- `wallhaven-remove`: the trash button in the Browse details panel deletes the download; the library marks it gone.
- `wallhaven-unreachable`: offline, the page says `Wallhaven can't be reached` and tries again later.

## How to get to it (user POV)

- Until #186 adds the provider dropdown under the Browse title: `/workshop?remote=wallhaven`.
- Installed: a downloaded Wallhaven image, like any other wallpaper.

## Driving it with lwe

Preconditions:

- Network access to wallhaven.cc. Keep runs light: the API allows 45 calls a minute, and every home section is one call.
- A fake `swaybg` first on `PATH` that logs its argv and `exec -a "swaybg $*" sleep 600` (see [Apply wallpaper](./wallpaper-apply.md)), so nothing draws on the desktop. Add a fake `hyprctl` answering `monitors -j` with one made-up screen such as `WH-1`, and fake `xrandr`, `wlr-randr` and `gnome-randr` that exit 1, so the app never names a real screen.
- Launch with `PATH=<fake bin>:$PATH $LWE launch web`.

- **Home.** `$LWE drive goto "/workshop?remote=wallhaven"`, then `$LWE drive wait --text "See more"`. The snapshot has `heading "Top this month"`, `textbox "Search Wallhaven..."` and `button "Top list"`.
- **Search.** `$LWE drive click --role button --name Browse --exact --within main`, then `$LWE drive fill --role textbox --name "Search Wallhaven..." --value "mountain lake"`. Cards titled `Wallhaven <id>` show mountain lakes.
- **Sort and filter.** Click `Top list`; the menu lists the six sorts. Pick `Relevance`. Click `Filters`, pick `21:9`, press Escape: the bar shows a `21:9` chip, and an opened item's Resolution is ultrawide, such as `2560 x 1080`.
- **Download.** Click a card's heading, then `$LWE drive click --role button --name Download --within aside` and `$LWE drive wait --role button --name Apply --within aside`. The folder `$RUN/config/Linux Wallpaper Engine/downloads/wallhaven` has `wallhaven-<id>.jpg` and `.meta/<id>.json`, and `$LWE db "SELECT id, title, author FROM wallpapers WHERE id LIKE 'wallhaven:%'"` has a row titled by its first three tags.
- **Apply.** In Installed, search the title, open it and click `Apply` (`--exact --within aside`). The footer shows the title on the fake screen, `pgrep -af '^swaybg '` shows `swaybg --output WH-1 --image .../wallhaven-<id>.jpg --mode fill`, and `screen_state` has `wallhaven:<id>`. Stop it from the footer.
- **Remove.** Back on Browse, open the same item and click `--css "aside button:has(svg.lucide-trash-2)"`. The button returns to `Download`, the folder holds only `.meta`, and the row's `on_disk` is 0.

## Gotchas

- Results are live; assert structure and relevance, not ids.
- Search results carry no tags, so Browse cards are titled `Wallhaven <id>`. Only a download, which reads the wallpaper's details, has tags and an uploader.
- The search box is shared with Steam's Browse page, so a search typed on one shows on the other.
- `$LWE doctor` can report `FAIL Electron main uses isolated XDG_CONFIG_HOME` when `node_modules/electron` is a bun symlink: it compares argv[0] with the unresolved path. Check `/proc/<electron pid>/environ` by hand.
- The details panel's trash button still says `Unsubscribe` in its tooltip, as for Steam.
