# Installed library

The Installed page lists every Wallpaper Engine wallpaper downloaded through Steam. Users search it, filter it by tags, compatibility, resolution, age rating and type, sort it, and click a card to open a details panel with metadata, Apply, and per-wallpaper settings.

## Sub-features

- `library-list`: the grid renders local wallpapers as square tiles, 4px apart (`img` + `heading [level=3]`). The size setting picks how many fit: at 1400px, 9 Compact, 7 Medium or 4 Large.
- `library-tile`: hovering a tile, or reaching it with Tab, shows its name and its button over the picture. A touch screen without a mouse always shows them. A picture that is missing or does not load shows the name instead.
- `library-search`: the `Search wallpapers...` box narrows the grid by title as you type.
- `library-filter`: the bar holds the search, pinned options, a colour strip and the sort. When the pins, colours and sort leave too little room for the search, the pins and colours move to a second row. `Filters` opens Tags, Type, Resolution, Compatibility and Age rating under it. The panel closes once the mouse has been off it and the bar for a second. A picked tag that is not pinned joins the pinned options, at their start, until it is turned off. Typing `#` in the search lists the tags that fit; Enter picks the first, and so does a space after a tag's full name. Other picks that are not pinned only add to the number on `Filters`, which is 1 by default for age rating G.
- `library-pin-filter`: the pin beside an option puts it on the bar or takes it off. Scene, Video, Web and Image are pinned at first. Pins are kept in local storage (`pinned-filters`), one list for the library and one per remote. On the bar each kind looks different: a tag has a `#`, a resolution a small screen of its shape, a type its icon, compatibility its dot and an age rating a boxed letter.
- `library-color`: a colour keeps the wallpapers whose preview has it among its three strongest colours. Vivid parts weigh more than dull ones, a colour with under a tenth of the total weight is left out, and grey counts only when it is the strongest. The first pick reads every preview, then the colours are remembered (`wallpaper-colors` in local storage). `Edit colours` after the strip hides or shows each colour and adds custom ones, which match pictures close in hue and brightness (`bar-colors` in local storage).
- `library-sort`: the sort menu offers Name, Date Added, Size, Recent and Ascending/Descending, then `Tiles`, which sets the size of the tiles in every grid (see `settings.md`).
- `library-preview`: a card shows a small still of its preview. An animated preview plays while the card is hovered or has keyboard focus, never with reduced motion. The details panel always plays it.
- `library-details`: clicking a card opens the details panel (`complementary`) with title, author, Type, Resolution, Size, Tags, Compatibility and Settings.
- `library-refresh`: `Refresh` rescans the Steam folders.

## How to get to it (user POV)

- Bottom bar `Installed`. It is the default route `/`.
- The status bar's active wallpaper title navigates to `/?wallpaper=<path>` and opens that wallpaper's details.
- The scan reminder banner links to Settings, not here. Ignore it for this feature.

## Driving it with wpx

Preconditions:

- `$WPX doctor` is healthy. The user's Steam library has at least one installed wallpaper, so `$WPX drive count --role heading --exact --name "<any title>"` is ≥ 1.
- Filters are at defaults. Each run starts fresh, so the age rating is `G` only.

- **List.** Open Installed. Run `$WPX drive click --role button --name Installed --exact` and `$WPX drive snapshot --css main --path $A/library-list.aria.txt`. The main region shows `heading "Installed"` and at least one `heading [level=3]`. Pick one title as `$T` and a distinctive word from it as `$Q`.
- **Search.** Type the word. Run `$WPX drive fill --role textbox --name "Search wallpapers..." --value "$Q"`, then `$WPX drive snapshot --css main --path $A/library-search.aria.txt`. Every remaining `heading [level=3]` contains `$Q` (case-insensitive), and titles without it are gone.
- **Clear search.** Run `$WPX drive fill --role textbox --name "Search wallpapers..." --value ""`. The full grid returns.
- **Filter.** Run `$WPX drive click --role button --name Filters --exact`, `$WPX drive snapshot --css '[data-slot=popover-content]'` to list the options, then click a tag (`--role button`) and press Escape. The tag shows pressed at the start of the pinned options and the grid shrinks. Undo it with `Clear filters` at the top of the panel, which also clears the default age rating but not the search. `Clear pins` beside it takes every pinned option off the bar.
- **Pin.** Open `Filters` and click `Pin <tag>`: the tag joins the bar, and is still there after `$WPX drive reload`. `Unpin <tag>` removes it.
- **Colour.** Click `Blue` on the bar: the grid fills with blue wallpapers as previews are read. Click it again to clear it.
- **Sort.** Run `$WPX drive click --role button --name Name --exact`, then `$WPX drive click --role menuitem --name Size`. The sort button now reads `Size` and the card order changes. `$WPX store settings` shows `"sortBy": "size"`.
- **Preview.** Run `$WPX drive attr --css '[data-wallpaper-path] img' --attr src`, which prints a `data:image/webp` still. `$WPX drive hover --css '[data-wallpaper-path]' --nth 0` on an animated one turns it into the preview file's own URL.
- **Tile.** Run `$WPX drive hover --role heading --name "$T" --exact`, then `$WPX drive screenshot`: the name and `Apply` are over the bottom of the picture. The button itself is in [Apply wallpaper](./wallpaper-apply.md) (`apply-tile`).
- **Details.** Click a card. Run `$WPX drive click --role heading --name "$T" --exact`, then `$WPX drive wait --role heading --name "$T" --exact --within aside` and `$WPX drive snapshot --css aside --path $A/library-details.aria.txt`. The panel has `heading "$T" [level=2]`, an `Apply` button, `Type`/`Resolution`/`Size`, and a `Settings` section. If `--within aside` doesn't match, use `--css 'xpath=//*[@role="complementary" or local-name()="aside"]'` with `snapshot`.
- **Proof.** Run `$WPX drive screenshot --path $A/library-details.png`. The screenshot shows the bottom bar, the filtered or searched grid, and the open details panel.

## Gotchas

- The grid is virtualized (`@tanstack/react-virtual`): offscreen cards aren't in the DOM. Search for a title before asserting it exists. Don't scroll and count.
- Default age-rating filter `G` hides R and PG13 wallpapers. A wallpaper missing from the grid may just be filtered out.
- A heading is both the card title and the panel title once the panel is open. Use `--exact`, and scope to the panel when asserting it opened.
- `Refresh` rescans disk and can take seconds with large libraries. Wait for a known heading.
- Headless Chromium has no mouse, so `wpx`'s `web` target shows every tile's name and button at rest, as on a touch screen. To see the hover look, open the run's URL in a Chromium started with `--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4`.
- Content depends on the user's Steam library. Never record a specific title as a permanent precondition.
