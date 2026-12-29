# 16. Every playlist is smart: an item is a wallpaper or a rule, and a desktop theme is a provider

Status: proposed, 2026-12-25. Builds on ADR 0001, 0006 and 0011. Issues: JAG-75, JAG-225.

## Context

A desktop theme comes with wallpapers. Omarchy's Everforest has its own, Gruvbox has others, and switching theme switches them. Users want a playlist on top of that: the theme's wallpapers with some of their own, which goes on playing the right ones when the theme changes. It has to work on Omarchy, and on any other system whose themes live somewhere else.

A playlist was a list of wallpaper ids, so it could only name wallpapers of one theme.

## Decision

### One kind of playlist

There is no "smart" type beside a plain one. A playlist's item is a wallpaper, or a rule that stands for whichever wallpapers it finds now:

```ts
// packages/contracts/src/playlist.ts
type PlaylistItem =
  | { kind: 'wallpaper'; id: WallpaperKey; when?: PlaylistWhen }
  /** The wallpapers the desktop's current theme comes with. */
  | { kind: 'theme'; when?: PlaylistWhen }

/** Some of the desktop's themes: every one when nothing is set. */
type PlaylistWhen = { scheme?: 'light' | 'dark'; themes?: [string, ...string[]] }
```

A playlist with only wallpapers is what playlists were before. `Playlist.items` is what the user saved. `Playlist.wallpapers` is what the items stand for now, worked out on every read (`resolveItems`), and it is what a rotation plays and the Playlists page shows.

- A wallpaper the playlist names itself plays where it is named, and as often. A rule gives the rest of its wallpapers once, by file name, where the rule is.
- `when` works without named themes too: every desktop has a light or dark scheme, which the system theme service reads.

### Every theme's wallpapers are in the library

The `theme` provider lists the images of **every** theme, not only the current one's, each with the id `<theme>/<file name>`, such as `theme:everforest/1-tree-tops.webp`. "The current theme's" is worked out when a playlist is read, from the ids and the theme's name.

- A theme switch changes nothing in the library. A wallpaper the user picked from another theme stays playable.
- The library page, the playlist editor and Random offer only the current theme's (`isOffered`), so 24 Omarchy themes do not add a hundred cards.

### Where themes are is data

A **theme source** says how to find the current theme's name and each theme's wallpapers. Omarchy's is built in (`src/main/utils/theme-source.ts`). Any other system describes its own in `~/.config/wallpaperx/theme.json`:

```json
{
  "name": { "file": "~/.config/my-themes/current" },
  "wallpapers": ["~/.config/my-themes/{name}/wallpapers"]
}
```

- `name` is the current theme's name, or a file whose first line holds it.
- `wallpapers` lists folders of images, or image files. `{name}` stands for each theme's name, so every theme is found. A path without it belongs to the current theme.
- So a theming tool can also write the whole file on every switch: `{ "name": "dawn", "wallpapers": ["~/walls/dawn"] }`. The images of a theme the file no longer names stay in the library while they are on disk, so a playlist that names one plays on.
- An image two themes name belongs to both.
- What `{name}` finds is a folder, or an image when the path ends with the name. Another file beside the themes, such as the one that names the current theme, is not a theme.

The user's file wins over Omarchy. One that cannot be read says why in Settings → Providers, and does not fall back to Omarchy. The app watches the file, the name and the folders, also the ones that do not exist yet, so a switch shows without a restart.

`SystemTheme` gains `name`, and `themes`, every theme's name, for the editor to offer. `getTheme` answers with the last theme read, which the watch keeps up to date, unless asked for a `fresh` one, since every read of a playlist with rules asks for it.

### A rotation follows

The rotation service listens for a change of the theme or the library. It waits until the library holds what the providers found, and reloads the running playlists whose wallpapers are other ones since (ADR 0006's `reload`):

- **The item showing stays** while it is still in the playlist, with its time. When it is gone, the first wallpaper that is new shows at once, so a theme switch starts on the new theme's own.
- **A shuffled cycle goes on.** What played stays behind it, and what is new is shuffled into the rest. Before, any edit shuffled the whole cycle again. A rest still in the playlist's own order is shuffled, as when a sequential playlist is made random.
- **Nothing to play is not the end.** While the rules find nothing, as with picks for another theme only, the screen keeps what it shows and the rotation waits. Starting such a playlist is refused, with the reason. A playlist with no items still ends its rotations.
- **At launch** a rotation takes up a theme that changed while the app was closed. The screens come back from the library as last saved, so launch does not wait for a scan, and are checked again once the library has settled.

### A theme starts a playlist

A playlist can have a trigger, `startWhen`, which is a `PlaylistWhen` too: `{}` is every theme. When the desktop switches to a theme it matches, the playlist starts on every screen by itself, over whatever they show. Together with a `theme` item, applying a theme plays its wallpapers with the user's own. The editor calls it **Auto-start**, and turning it on adds the `theme` item, which the user can remove.

- **A switch pulls it, not a state.** The trigger is looked at once, when the theme's name or its light or dark scheme changes. A wallpaper the user applies afterwards, or a stop, stands until the next switch. Saving a trigger starts nothing.
- **One playlist starts.** Of the triggers that match, the one naming the theme wins over one for its scheme, and that over one for every theme; between equals, the playlist edited last. A playlist with nothing to play on this theme, or none of it installed, or only images in window mode, is passed over.
- **One that already plays is left alone**, on the screens it plays on, and paused if it is. It takes up the new theme as any running playlist does.
- **One that cannot start changes nothing.** Each screen goes back to the playlist or wallpaper it had, as when the program that draws images is missing. One that fails to show its first item tries the others, and the screen goes back once all have failed. That holds for a playlist the user starts too.
- **Also for a switch made while the app was closed.** The theme last seen is saved (`seen_theme`), after the playlist started, and the next launch compares. The first launch ever only saves it.
- **Nothing ends a playlist but the user or another trigger.** Leaving the theme that started it does not stop it.

This needs the scheme to be the new theme's at the moment of the switch. Omarchy writes the theme's name first and tells the desktop portal its scheme seconds later, so on Omarchy the scheme is read from the theme's own `colors.toml`, by Omarchy's rule, before the portal is asked. Only in an Omarchy session, which sets `OMARCHY_PATH`: files left by an Omarchy the user moved away from do not count.

### Storage

Migration `0006_playlist_rules` makes `playlist_items` again with a `kind`, a `wallpaper_id` only a wallpaper has, and `plays_when` as JSON. Every saved item becomes a `wallpaper` one. A new kind of rule needs no new table. `0007_playlist_triggers` adds `playlists.start_when`, as JSON, and the one-row table `seen_theme`.

## Why

- **One list says it all.** Order, shuffle, interval and overrides work the same for a pick and a rule, and there is one editor.
- **Rotation knows nothing about themes.** It plays a list of ids and is told when the list changed.
- **A theme as a provider reuses the library.** Scanning, watching, thumbnails, applying one by hand and the image renderers all work already.
- **A source is one small file.** Omarchy is not special in the code, only the one that is built in.

## What we gave up

- **A theme switch re-shows every screen that plays the theme at once**, so each restarts its backend together.
- **Two programs draw.** Omarchy draws its own background on a switch, under the app's. Which surface is on top is the compositor's choice (ADR 0013); the app's is the newer one after a switch, but nobody has checked this on a real screen.
- **Images only.** Omarchy also plays videos as backgrounds. The app has no renderer for a plain video yet, so they are left out.
- **An older release does not know rules.** It leaves them out of what it plays, and drops them when it saves the playlist. The migration keeps a backup of the file as it was.

## Rejected

- **A smart playlist type beside the plain one.** Two editors, two tables and two code paths for one list.
- **Listing only the current theme's wallpapers.** Each switch would take the old ones off disk in the library and put them back later, picks from another theme would show as missing, and a rotation would depend on a rescan finishing first.
- **Reading Omarchy's staged folder** (`current/theme/backgrounds`). A switch replaces it while it runs.
- **A map from theme to playlist** (JAG-75 as written), in a table and on a screen of its own. A trigger on the playlist gives the same: a playlist per theme, each with its own interval and overrides, and one for the rest.
- **An Omarchy `theme-set` hook that calls the app.** It would work on Omarchy only, need a file in the user's config, and miss a switch while the app is closed. The app already watches the theme on every system.
- **Asking a command for the theme's name.** Any command can write its answer to a file.

## Still open

- **Rules over the library** (JAG-226), such as every scene tagged Landscape. The item type leaves room for a `filter` kind; it waits for the shared filter model (JAG-196).
- **Other conditions**, such as the time of day (JAG-66), would be another field in `when`, for items and triggers alike.
