# Workshop

The Browse page browses Steam Workshop wallpapers for Wallpaper Engine (app 431960), and the other sources, without leaving the app. Its home view has a section per sort (Trending, New, ...) and per topic (Nature, Anime, ...), which users can favorite; a search, a filter or a section's title shows a full, paged grid instead. Steam's data comes through `steamworks.js`, so Steam must be running and logged in.

## Sub-features

- `workshop-home`: the home view shows favorite sections first, then the sorts, then the topics in a random order that lasts for the session. More load as the page scrolls. The star beside a section adds it to the favorites.
- `workshop-source`: the icons at the start of the bar pick the source. While Steam is closed its icon is dimmed and starts Steam, and Browse opens on Wallhaven.
- `workshop-browse`: a section's title (`All of <section>`) shows all of it, in a paged grid with `Back`. Picking a sort, searching or filtering does too.
- `workshop-search`: `Search workshop...` queries the Workshop.
- `workshop-filter-sort`: the filter bar and its sort button (`Trending`, ...). These persist as `workshopFilter*` and `workshopSortBy` in the store.
- `workshop-tile-download`: a tile's button downloads the item, with its progress on the tile, and turns into the play button once it is in the library. The same for Wallhaven, dharmx and bjarneo.
- `workshop-details`: clicking an item opens it in place, as in Installed. Until it is downloaded its buttons are `Details of <title>` and `Download <title>`. Downloading subscribes, which puts it into the Installed library.

## How to get to it (user POV)

- Bottom bar `Browse` (`/workshop`).

## Driving it with lwe

Preconditions:

- `$LWE doctor` is healthy.
- Steam is running and logged in (`pgrep -x steam` or `pgrep -f steamwebhelper`), and there is network access. If not, report every `workshop-*` sub-feature as **unverified: Steam not running**. Don't substitute anything else.

- **Open.** Run `$LWE drive click --role button --name Browse --exact --within "footer"`, then `$LWE drive wait --role group --name Source`. It holds a button per source, with `Steam Wallpaper Engine` pressed.
- **Home loads.** Run `$LWE drive wait --css 'main button[title="All of Trending"]'`, then capture `$LWE drive snapshot --css main --path $A/home.aria.txt`.
- **See all.** Run `$LWE drive click --css 'main button[title="All of Trending"]'`. A paged grid with `heading "Trending"` and `Back` appears. Capture a snapshot and a screenshot.
- **Search.** Run `$LWE drive fill --role textbox --name "Search workshop..." --value "nature"` and wait for the results to change. The result titles relate to the query.
- **Sort.** Run `$LWE drive click --role button --name Trending`, then pick another `menuitem`. The button label changes, and `$LWE store settings | jq .workshopSortBy` matches it.
- **Subscribe (only with the user's consent: it changes their real Steam subscriptions and downloads files).** Click `Download <title>` on an item. It then appears in Installed after `Refresh`. Unsubscribe afterwards.

## Gotchas

- Without Steam, the page shows empty or loading sections. That is an environment limitation, not a pass and not necessarily a bug.
- Subscribing and unsubscribing are real Steam account actions. Never do them by default.
- Results are live Workshop data and change minute to minute. Assert structure and query relevance, not specific titles.
- The default workshop age-rating filter is `G` (the 1 on `Filters`).
