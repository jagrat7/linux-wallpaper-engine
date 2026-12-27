# 12. Index catalogs are searched in the app

Status: accepted, 2026-12-01. Builds on ADRs 0001, 0004, 0010 and 0011, and amends ADR 0001's "one provider per kind of source" for them. Issues: JAG-73, JAG-231.

Note, 2026-12-27: the code now calls a backend a host program (`HostProgramService` in `src/main/services/host-programs/`, `HostProgram`, `HostProgramState`, `missing-host-program`, ...). This ADR keeps the names it was written with.

## Context

JAG-73 picked two wallpaper collections on GitHub to browse in the app, dharmx/walls and bjarneo/wallpapers. Users pick single wallpapers, and each one is downloaded into the library. JAG-73 left five questions open. They were answered from the repositories on 2026-11-30.

Neither has an API. Each publishes one list file, its index, which its own gallery website reads. Steam Workshop and Wallhaven are searched by their servers; these two can only be searched by reading the whole index.

### What the indexes hold

| | dharmx (dharmx/walls) | bjarneo (bjarneo/wallpapers) |
| -- | -- | -- |
| Index | `docs/manifest.json`, 0.5 MB | `wallpapers.json`, 35.7 MB (4.7 MB gzipped on the wire) |
| Shape | `{ generatedAt, categories[], files[] }` | An object keyed by `<tone>/<color>/<file>` |
| Entries | 1,653 files in 52 categories | 3,088 images |
| Per entry | `category`, `name`, `path`, `ext`, `type` (`image` or `video`), `bytes`, `alt`, `width`, `height` | `title`, `description`, `tags`, `tone` (`dark` or `light`), `color` (9 buckets), `colors` (16 hex codes), `theme`, `scheme`, `width`, `height`, `dimensions`, `size_bytes`, `thumb_path`, `medium_path`, `themes` |
| Kinds of file | 989 JPG, 555 PNG, 72 JPEG, 21 WebP, 5 GIF, 11 MP4. The MP4s have no size | 3,007 JPG, 80 PNG, 1 JPEG. All landscape and at least 1080p. Animated ones are in `live.json`, not in the index |
| Images | In the repository, on raw.githubusercontent.com | Not in git (its `.gitignore`). In Hetzner Object Storage at `https://wallpapers.hel1.your-objectstorage.com/<path>`, the `WALLPAPERS_BASE_URL` of its deploy workflow |
| Previews | None. Its own gallery resizes through images.weserv.nl | `cache/thumb/` (256 px, about 8 KB) and `cache/medium/` (1024 px, about 50 KB) beside the images |
| Licence | None (GitHub reports no licence). The README says the images belong to their artists | None |

`themes`, five generated Omarchy colour themes per image, is 93% of bjarneo's index. A full dharmx image is about 1 MB (median), and the largest file is a 46 MB MP4. The galleries' websites (dharmx.is-a.dev/walls, bjarneo.github.io/wallpapers) read the same files; bjarneo's wraps the same data in a 4.9 MB script.

## Decision

dharmx and bjarneo are **index catalogs**: online catalogs read from the one index each publishes and searched in the app. Steam Workshop and Wallhaven are **API catalogs**. Each index catalog is a provider and a remote of its own, with ids `dharmx` and `bjarneo`, listed after Steam and Wallhaven on the Browse page and in Settings. There is no "Git" source and no list of repositories.

### One shape, two services

- `IndexCatalogRemote` (`src/main/services/remotes/index-catalog/`) holds everything the two share. `DharmxRemote` and `BjarneoRemote` extend it with their source (`DHARMX_SOURCE`, `BJARNEO_SOURCE` in `packages/contracts/src/index-catalog.ts`) and their index parser. Each is one class and its instance.
- `IndexCatalogProvider` (`src/main/services/providers/index-catalog/`) reads one catalog's download folder; the provider service builds one per catalog, by id, with its remote.
- Adding a third index catalog is a source constant, a parser and two small classes.

### Reading the index

- The remote fetches its index from raw.githubusercontent.com and cuts each entry down to `IndexEntry`: path, title, category, tone, colour, tags, size and the preview path. bjarneo's `theme` is its category. Only that is kept, so bjarneo's index is saved in about 1.2 MB.
- The cut-down index is saved in `catalog-indexes/<id>.json` in the app's data folder, with GitHub's ETag. It is used for `INDEX_CATALOG_TTL_MS` (30 minutes). After that, the remote sends `If-None-Match`, which costs a 304 when nothing changed. When the check fails, the saved copy is used as it is, and is not checked again until the outage is over. A changed index announces `remote.controls` again, for its new categories.
- Search, filters, sorting and paging run on the saved index. The cursor is an offset into the filtered, sorted list (`{ o }`). It also reads the page number the Browse page's numbered pages send (`{ p }`, as Steam's cursor), counted in `INDEX_CATALOG_PAGE_SIZE`, which `browse` answers as `pageSize`.
- An entry whose path is absolute, holds an empty or hidden segment (`.`, `..`, `.meta`), a backslash or a NUL is dropped, because a download writes that path under the library folder, beside the hidden details and part files. A path listed twice is listed once, the first time.

### What it offers

- **Filters:** `category`, `tone`, `color` and `resolution` ("at least this size"), built from what the index holds. A filter with no values is left out, so dharmx shows category and resolution only. An unknown key is ignored rather than emptying the page. The Browse page draws them from `controls`, so neither catalog needs page code of its own.
- **Sorts:** default order, title, largest first. Any other sort keeps the index's order.
- **Home sections:** "All wallpapers", pinned and there before the index loads, then the twelve biggest categories.
- `controls` is a getter. Reading it starts loading the index, and the remote announces `remote.controls` once it arrives, so the page reads the categories again. That is a new invalidation key, not an interface member.

### Previews

- bjarneo: its own 1024 px preview from its storage.
- dharmx: the full image resized to 640 px by wsrv.nl (`INDEX_CATALOG_PREVIEW_PROXY_URL`), the service dharmx's own gallery uses under its former name, images.weserv.nl. The proxy only sees which previews are loaded. Downloads never go through it.

### Downloads

- A wallpaper's id is its path in the catalog, `anime/foo.jpg`, so its library key is `dharmx:anime/foo.jpg`. A download fetches that one file into `downloads/<id>/<path>` in the app's data folder, through a hidden part file. What the index says about it (title, category, tags, size) is saved in `downloads/<id>/.meta/` beside it, so the library shows the index's title and tags. Its author is the catalog's name: neither index names artists.
- bjarneo's files come from its object storage (`mediaUrl`); dharmx's from raw.githubusercontent.com.
- Progress is in `status().downloads`. A finished download lands on disk, and the provider's watcher picks it up (ADR 0004).

### What is shown

- MP4s are left out. There is no video renderer yet (`KIND_BACKENDS.video` is null).
- The remote lists the same image files as the local provider (`IMAGE_FILE_EXTENSIONS`). GIFs are listed and show their first frame, as ADR 0010 accepted. WebP is listed too: ADR 0013 says what swaybg needs to draw it.

### Reachability

A request that receives nothing for `INDEX_CATALOG_IDLE_TIMEOUT_MS` (20 seconds) fails, whether no answer came or the answer stopped half way. A slow answer that keeps arriving never times out, so bjarneo's index loads on a slow connection.

When a catalog cannot be reached, answers 429 or 5xx, or sends an index that is missing or unreadable, it starts an outage, with "dharmx can't be reached" (or bjarneo, or the reason). The outage lasts 30 seconds, doubling with each one in a row up to 5 minutes; only a readable index or image ends the run. When it ends, `remote.status` is announced and the Browse page tries again, as the Wallhaven remote does. The other catalog is unaffected.

During an outage, a catalog with a saved index is still browsed from it, and its `status()` stays `ready`; downloads fail with the outage's message. Without one, `status()` is `unavailable` with the message and `browse` rejects.

### Licences

Neither repository has a licence. The app never bundles, mirrors or hosts their images. It downloads one file when the user asks for it, for their own desktop, as a browser would, and shows the catalog as the author so the source stays visible. Whether to ship the two is the owner's call.

## Why

- **Users see sources, not transport.** "Git" named how the app fetched, not what the user browses. bjarneo's images are not even in git. Each catalog is its own entry, like Wallhaven.
- **No clone.** dharmx/walls is 3.3 GB. The index is all the remote needs to browse.
- **One small copy.** Cutting the index down makes bjarneo's 35.7 MB file cheap to keep and to search, and the ETag makes a recheck nearly free.
- **Previews stay cheap.** A grid page is 48 previews of about 50 KB, not 48 full images of about 1 MB.
- **The same shapes as Wallhaven.** The download folder, the part file, the details beside it, the outage rules and the provider's watcher match the Wallhaven remote.
- **No new interface members.** `controls` is a getter, and the new event is an invalidation key.

## What we gave up

- **A third party for dharmx previews.** wsrv.nl sees the user's IP and which previews they load. Making previews in the app would have downloaded every full image anyway.
- **Users can't add catalogs.** Each one needs its own parser, so it is added in code.
- **bjarneo's images live outside GitHub.** If its storage moves, `BJARNEO_SOURCE.mediaUrl` has to change.
- **The whole index, once.** bjarneo's first browse downloads 4.7 MB. Neither catalog offers anything smaller.

## Rejected

- **One "Git" provider and remote with a repository list in settings.** Built first, then replaced before merging. Adding a repository only worked for repositories that ship one of these two index files, so in practice only these two; the Browse page showed "Git" with the repositories as sections and a filter; and it needed `add-repository` and `remove-repository` kinds on `provider.mutate`.
- **The galleries' websites as the source.** They read the same files, and a redesign could rename or reshape their copies without notice.
- **Cloning, or a sparse checkout.** Needs git on the machine and still downloads far more than the user picks.
- **The GitHub contents API.** 60 calls an hour without a token, and it has no titles, tags or sizes.
- **Loading full images in the grid.** About 48 MB a page for dharmx.
