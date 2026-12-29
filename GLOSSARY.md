# wallpaperX Glossary

The words for where wallpapers come from, how they are shown, and what runs them.

## Sources

**Provider**:
A place wallpapers come from, such as Steam Workshop, Wallhaven, dharmx, bjarneo or local folders. It knows which of its wallpapers are on disk. Browsing and downloading belong to its remote.
_Avoid_: Source, driver, workshop (as a general word)

**Library**:
The wallpapers that are on disk and ready to show, gathered from every provider.
_Avoid_: Installed list, catalog (on its own)

**Online catalog**:
The wallpapers a provider offers on the internet that are not on disk yet. Local folders have none.
_Avoid_: Workshop

**Remote**:
The driver for one online catalog. It searches the catalog, downloads from it and takes back downloads. It has the same id as the provider whose library its downloads land in. The Steam remote (`src/main/services/remotes/steam/`) replaces the old workshop service.
_Avoid_: Catalog service, `provider.remote`

**API catalog**:
An online catalog its own server searches, such as Steam Workshop or Wallhaven.
_Avoid_: Live provider

**Index catalog**:
An online catalog published as one list file, its index, which the app reads whole and searches itself, such as dharmx's or bjarneo's. Each one is a provider of its own.
_Avoid_: Git repository, git provider, non-API provider, collection

**Local folder**:
A folder on disk the user adds. The local provider reads its files where they are; nothing is downloaded or copied. It has no online catalog.
_Avoid_: Collection, import

**Provider status**:
Whether a provider can be used right now, and the reason when it cannot. What is downloading is part of the remote's status.
_Avoid_: Snapshot, connection state

**Installed provider**:
A provider this version has whose backends are on this machine. Until the app installs providers itself, nothing else decides it. One that is installed but cannot be used right now, such as Steam with no library folder, is still installed and shows why.
_Avoid_: Enabled provider

**Providers section**:
The part of Settings that lists every provider, installed ones first, and whether each is set up here. Providers have no page of their own; the Browse page picks one from a dropdown.
_Avoid_: Providers page, sources page, providers screen

**Desktop theme**:
The theme the user's desktop has, by name, such as Omarchy's `everforest`, with the wallpapers it comes with. Not the app's own look, which is a setting.
_Avoid_: System theme (the app's setting that follows the desktop's colors)

**Theme source**:
Where a desktop keeps its themes: how to read the current one's name, and the folders each one's wallpapers are in. Omarchy's is built in; any other is one file the user writes.
_Avoid_: Theme provider, theme config

**Browse page**:
The page where the user browses the online catalog of any provider, one at a time, picked from a dropdown in its header. It replaces the Workshop page.
_Avoid_: Workshop page

## Playback

**Wallpaper kind**:
What a wallpaper file is, which decides the renderer that shows it: a Wallpaper Engine project, an image or a plain video. Wallpapers from different providers can share a kind.
_Avoid_: Format, media type, type (type is the filter shown in the UI)

**Renderer**:
The part that knows how to show wallpapers of one or more kinds using one backend.
_Avoid_: Player, engine

**Backend**:
The outside program that draws a wallpaper on a screen, such as `lovely`, swaybg or awww.
_Avoid_: Engine, daemon (as a general word)

**Renderer choice**:
The renderer the user picks for a wallpaper kind that has more than one, such as swaybg or awww for images. When it cannot work on the machine, another one that can draws the kind instead.
_Avoid_: Backend setting, image engine

**Session**:
One running backend and the screens it draws, together with the means to stop, pause and resume it.
_Avoid_: Process, instance

**Supervisor**:
The part that tracks every session, remembers what each screen shows, and picks the renderer for each item. It never starts or stops a backend itself.
_Avoid_: Process manager, orchestrator

**Playlist item**:
One line of a playlist: a wallpaper, or a rule such as "the desktop theme's wallpapers" that stands for whichever wallpapers it finds now. It can be for some desktop themes only.
_Avoid_: Smart playlist (every playlist is one), entry, source

**Trigger**:
The desktop themes a playlist starts with by itself, when the user switches to one of them. The editor calls it Auto-start.
_Avoid_: Hook, schedule, theme mapping

**Rotation**:
A playlist running on one screen: the item it shows, when it switches next, and whether it is paused. The app runs it, not the backend.
_Avoid_: Playlist session, playlist process, runner

**Half**:
One of the two lists of a day and night playlist, `day` or `night`. A rotation plays one and keeps its place in the other.
_Avoid_: Group, sub-playlist

**Screen**:
One monitor a wallpaper is shown on, named by its output, such as `DP-1`.
_Avoid_: Display, monitor (in code and docs)

## Flagged ambiguities

- "Renderer" never means Electron's renderer process, which is the app's UI. The code under `src/renderer` is the UI.
- "Provider" never means a system-theme provider, which reads the desktop's theme.
- "Workshop" means only Steam Workshop, the online catalog of the Steam remote.
- "Session" never means a rotation. A session is one running backend; a rotation is a playlist running on a screen, and it starts a new session at every switch.
