# wallpaperX Glossary

The words for where wallpapers come from, how they are shown, and what runs them.

## Sources

**Provider**:
A place wallpapers come from, such as Steam Workshop, Wallhaven, git repositories or local folders. It knows which of its wallpapers are on disk. Browsing and downloading belong to its remote.
_Avoid_: Source, driver, workshop (as a general word)

**Library**:
The wallpapers that are on disk and ready to show, gathered from every provider.
_Avoid_: Installed list, catalog (on its own)

**Online catalog**:
The wallpapers a provider offers on the internet that are not on disk yet. Local folders have none.
_Avoid_: Workshop

**Remote**:
The driver for one online catalog. It searches the catalog, downloads from it and takes back downloads. It has the same id as the provider whose library its downloads land in. The workshop service is the Steam remote.
_Avoid_: Catalog service, `provider.remote`

**Git repository**:
A repository of wallpapers the user adds, such as dharmx/walls. The repository is never cloned. The git remote browses it online through the index file it ships, and downloads each wallpaper the user picks, one file at a time, into the app's library folder, as Wallhaven does. The git provider reads those downloads.
_Avoid_: Collection, cloned repo, git provider (for the repository)

**Local folder**:
A folder on disk the user adds. The local provider reads its files where they are; nothing is downloaded or copied. It has no online catalog.
_Avoid_: Collection, import

**Provider status**:
Whether a provider can be used right now, and the reason when it cannot. What is downloading is part of the remote's status.
_Avoid_: Snapshot, connection state

**Browse page**:
The page where the user browses the online catalog of any provider. It replaces the Workshop page.
_Avoid_: Workshop page

## Playback

**Wallpaper kind**:
What a wallpaper file is, which decides the renderer that shows it: a Wallpaper Engine project, an image or a plain video. Wallpapers from different providers can share a kind.
_Avoid_: Format, media type, type (type is the filter shown in the UI)

**Renderer**:
The part that knows how to show wallpapers of one or more kinds using one backend.
_Avoid_: Player, engine

**Backend**:
The outside program that draws a wallpaper on a screen, such as `linux-wallpaperengine` or awww.
_Avoid_: Engine, daemon (as a general word)

**Session**:
One running backend and the screens it draws, together with the means to stop, pause and resume it.
_Avoid_: Process, instance

**Supervisor**:
The part that tracks every session, remembers what each screen shows, and picks the renderer for each item. It never starts or stops a backend itself.
_Avoid_: Process manager, orchestrator

**Rotation**:
A playlist running on one screen: the item it shows, when it switches next, and whether it is paused. The app runs it, not the backend.
_Avoid_: Playlist session, playlist process, runner

**Screen**:
One monitor a wallpaper is shown on, named by its output, such as `DP-1`.
_Avoid_: Display, monitor (in code and docs)

## Flagged ambiguities

- "Renderer" never means Electron's renderer process, which is the app's UI. The code under `src/renderer` is the UI.
- "Provider" never means a system-theme provider, which reads the desktop's theme.
- "Workshop" means only Steam Workshop, the online catalog of the Steam remote.
- "Session" never means a rotation. A session is one running backend; a rotation is a playlist running on a screen, and it starts a new session at every switch.
