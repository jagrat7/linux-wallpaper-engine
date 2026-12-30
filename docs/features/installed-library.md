# Installed library

The Installed page lists every Wallpaper Engine wallpaper downloaded through Steam. Users search it, filter it by tags, compatibility, resolution, age rating and type, sort it, and click a tile to open the wallpaper: it grows where it is, while the other tiles slide aside. The gear shows its settings beside it.

## Sub-features

- `library-list`: the grid renders local wallpapers as square tiles, 4px apart (`img` + `heading [level=3]`). The size setting picks how many fit: at 1400px, 9 Compact, 7 Medium or 4 Large.
- `library-tile`: hovering a tile, or reaching it with Tab, shows its gear (`Settings of <title>`) and its play button over the picture. A touch screen without a mouse always shows them. The name is the tile's tooltip and accessible name; a picture that is missing or does not load shows it instead.
- `library-search`: the `Search wallpapers...` box narrows the grid by title as you type.
- `library-filter`: the bar holds the search, pinned options, a colour strip and the sort. When the pins, colours and sort leave too little room for the search, the pins and colours move to a second row. `Filters` opens Tags, Type, Resolution, Compatibility and Age rating under it. The panel closes once the mouse has been off it and the bar for a second. A picked tag that is not pinned joins the pinned options, at their start, until it is turned off. Typing `#` in the search lists the tags that fit; Enter picks the first, and so does a space after a tag's full name. Other picks that are not pinned only add to the number on `Filters`, which is 1 by default for age rating G.
- `library-pin-filter`: the pin beside an option puts it on the bar or takes it off. Scene, Video, Web and Image are pinned at first. Pins are kept in local storage (`pinned-filters`), one list for the library and one per remote. On the bar each kind looks different: a tag has a `#`, a resolution a small screen of its shape, a type its icon, compatibility its dot and an age rating a boxed letter.
- `library-color`: a colour keeps the wallpapers whose preview has it among its three strongest colours. Vivid parts weigh more than dull ones, a colour with under a tenth of the total weight is left out, and grey counts only when it is the strongest. The first pick reads every preview, then the colours are remembered (`wallpaper-colors` in local storage). `Edit colours` after the strip hides or shows each colour and adds custom ones, which match pictures close in hue and brightness (`bar-colors` in local storage).
- `library-sort`: the sort menu offers Name, Date Added, Size, Recent and Ascending/Descending, then `Tiles`, which sets the size of the tiles in every grid (see `settings.md`).
- `library-preview`: a card shows a small still of its preview. An animated preview plays while the card is hovered or has keyboard focus, never with reduced motion. The open wallpaper always plays it.
- `library-details`: clicking a tile opens the wallpaper in place (`group "<title>"`), with `Close`, `Settings of <title>` and its play button on the picture. Another click on a different tile switches to that one; `Close` or Escape closes it. The gear, on the tile or on the open picture, shows `region "<title> settings"` (`#wallpaper-details`) beside or under it: type, resolution and size under the name, the display it plays on, its overrides, compatibility, author and tags.
- `library-refresh`: `Refresh` rescans the Steam folders.

## How to get to it (user POV)

- Bottom bar `Installed`. It is the default route `/`.
- The status bar's active wallpaper title navigates to `/?wallpaper=<path>` and opens that wallpaper.
- The scan reminder banner links to Settings, not here. Ignore it for this feature.

## Driving it with lwe

Preconditions:

- `$LWE doctor` is healthy. The user's Steam library has at least one installed wallpaper, so `$LWE drive count --role heading --exact --name "<any title>"` is ≥ 1.
- Filters are at defaults. Each run starts fresh, so the age rating is `G` only.

- **List.** Open Installed. Run `$LWE drive click --role button --name Installed --exact` and `$LWE drive snapshot --css main --path $A/library-list.aria.txt`. The main region shows `heading "Installed"` and at least one `heading [level=3]`. Pick one title as `$T` and a distinctive word from it as `$Q`.
- **Search.** Type the word. Run `$LWE drive fill --role textbox --name "Search wallpapers..." --value "$Q"`, then `$LWE drive snapshot --css main --path $A/library-search.aria.txt`. Every remaining `heading [level=3]` contains `$Q` (case-insensitive), and titles without it are gone.
- **Clear search.** Run `$LWE drive fill --role textbox --name "Search wallpapers..." --value ""`. The full grid returns.
- **Filter.** Run `$LWE drive click --role button --name Filters --exact`, `$LWE drive snapshot --css '[data-slot=popover-content]'` to list the options, then click a tag (`--role button`) and press Escape. The tag shows pressed at the start of the pinned options and the grid shrinks. Undo it with `Clear filters` at the top of the panel, which also clears the default age rating but not the search. `Clear pins` beside it takes every pinned option off the bar.
- **Pin.** Open `Filters` and click `Pin <tag>`: the tag joins the bar, and is still there after `$LWE drive reload`. `Unpin <tag>` removes it.
- **Colour.** Click `Blue` on the bar: the grid fills with blue wallpapers as previews are read. Click it again to clear it.
- **Sort.** Run `$LWE drive click --role button --name Name --exact`, then `$LWE drive click --role menuitem --name Size`. The sort button now reads `Size` and the card order changes. `$LWE store settings` shows `"sortBy": "size"`.
- **Preview.** Run `$LWE drive attr --css '[data-wallpaper-path] img' --attr src`, which prints a `data:image/webp` still. `$LWE drive hover --css '[data-wallpaper-path]' --nth 0` on an animated one turns it into the preview file's own URL.
- **Tile.** Run `$LWE drive hover --role button --name "$T" --exact`, then `$LWE drive screenshot`: the gear and the play button are over the bottom of the picture. The play button itself is in [Apply wallpaper](./wallpaper-apply.md) (`apply-tile`).
- **Details.** Run `$LWE drive click --role button --name "$T" --exact`, then `$LWE drive wait --role group --name "$T" --exact`. Run `$LWE drive click --role button --name "Settings of $T"` and `$LWE drive snapshot --css '#wallpaper-details' --path $A/library-details.aria.txt`. The panel has `heading "$T" [level=2]`, its type, resolution and size, `Display` and the overrides. Press Escape: both are gone.
- **Proof.** Run `$LWE drive screenshot --path $A/library-details.png`. The screenshot shows the bottom bar, the filtered or searched grid, and the open wallpaper with its settings.

## Gotchas

- Only the tiles near the view are in the DOM. Search for a title before asserting it exists. Don't scroll and count.
- Default age-rating filter `G` hides R and PG13 wallpapers. A wallpaper missing from the grid may just be filtered out.
- The tile of the open wallpaper stays under it, inert. Scope to `group "<title>"` for the open one's buttons, and to `#wallpaper-details` for its settings.
- `Refresh` rescans disk and can take seconds with large libraries. Wait for a known heading.
- Headless Chromium has no mouse, so `lwe`'s `web` target shows every tile's buttons at rest, as on a touch screen. To see the hover look, open the run's URL in a Chromium started with `--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4`.
- Content depends on the user's Steam library. Never record a specific title as a permanent precondition.
