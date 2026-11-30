# 13. Git repositories are browsed through the index they ship

Status: accepted, 2026-11-30. Builds on ADRs 0001, 0004 and 0010. Issues: JAG-73, JAG-231.

## Context

JAG-73 decided that wallpaperX browses git repositories of wallpapers, starting with dharmx/walls and bjarneo/wallpapers, without cloning them. Users pick single wallpapers, and each one is downloaded into the library. There is one `git` provider and one `git` remote for every repository (ADR 0001), and the repository list lives in settings. JAG-73 left five questions open. They were answered from the repositories on 2026-11-30.

### What the indexes hold

| | dharmx/walls | bjarneo/wallpapers |
| -- | -- | -- |
| Index | `docs/manifest.json`, 0.5 MB | `wallpapers.json`, 35.7 MB (4.7 MB gzipped on the wire) |
| Shape | `{ generatedAt, categories[], files[] }` | An object keyed by `<tone>/<color>/<file>` |
| Entries | 1,653 files in 52 categories | 3,088 images |
| Per entry | `category`, `name`, `path`, `ext`, `type` (`image` or `video`), `bytes`, `alt`, `width`, `height` | `title`, `description`, `tags`, `tone` (`dark` or `light`), `color` (9 buckets), `colors` (16 hex codes), `theme`, `scheme`, `width`, `height`, `dimensions`, `size_bytes`, `thumb_path`, `medium_path`, `themes` |
| Kinds of file | 989 JPG, 555 PNG, 72 JPEG, 21 WebP, 5 GIF, 11 MP4. The MP4s have no size | 3,007 JPG, 80 PNG, 1 JPEG. All landscape and at least 1080p. Animated ones are in `live.json`, not in the index |
| Images | In the repository, on raw.githubusercontent.com | Not in git (its `.gitignore`). In Hetzner Object Storage at `https://wallpapers.hel1.your-objectstorage.com/<path>`, the `WALLPAPERS_BASE_URL` of its deploy workflow |
| Previews | None. Its own gallery resizes through images.weserv.nl | `cache/thumb/` (256 px, about 8 KB) and `cache/medium/` (1024 px, about 50 KB) beside the images |
| Licence | None (GitHub reports no licence). The README says the images belong to their artists | None |

`themes`, five generated Omarchy colour themes per image, is 93% of bjarneo's index. A full dharmx image is about 1 MB (median), and the largest file is a 46 MB MP4.

## Decision

### Reading the index

- The git remote (`src/main/services/remotes/git/`) fetches each repository's index from raw.githubusercontent.com and parses it with the parser for its format (`walls-manifest` or `wallpapers-json`, `GIT_INDEX_FORMATS`). Each entry is cut down to `GitIndexEntry`: path, title, category, tone, colour, tags, size and the preview path. bjarneo's `theme` is its category. Only that is kept, so bjarneo's index is saved in about 1 MB.
- The cut-down index is saved per repository in `git-indexes/` in the app's data folder, with GitHub's ETag. It is used for `GIT_INDEX_TTL_MS` (30 minutes). After that, the remote sends `If-None-Match`, which costs a 304 when nothing changed. When the check fails, the saved copy is used as it is.
- Search, filters, sorting and paging run on the saved index. The cursor is an offset into the filtered, sorted list (`{ o }`). It also reads the page number the Browse page sends today (`{ p }`, as Steam's cursor).
- An entry whose path is absolute, holds `.` or `..` segments, a backslash or a NUL is dropped, because a download writes that path under the library folder.

### What it offers

- **Filters:** `repository`, `category`, `tone`, `color` and `resolution` ("at least this size"), built from what the indexes hold. A filter with no values yet is left out. The Browse page's Steam filters work as well as they can: `tags` matches the category and tags, `type` keeps images, and any other key, such as `ageRating`, is ignored rather than emptying the page.
- **Sorts:** repository order, title, largest first. Any other sort keeps repository order.
- **Home sections:** one per repository, then the twelve biggest categories. On the Browse page, Git is one entry; repositories are its sections and a filter.
- `controls` is a getter. Reading it starts loading the indexes it lacks, and the remote announces `remote.controls` once they arrive, so the page reads the categories again. That is a new invalidation key, not an interface member.

### Previews

- bjarneo: its own 1024 px preview from its storage.
- dharmx: the full image resized to 640 px by wsrv.nl (`GIT_PREVIEW_PROXY_URL`), the proxy dharmx's own gallery uses. The proxy only sees which previews are loaded. Downloads never go through it.

### Downloads

- A wallpaper's id is its repository and path, `dharmx/walls/anime/foo.jpg`. A download fetches that one file into `downloads/git/<owner>/<name>/<path>` in the app's data folder, through a hidden part file. What the index says about it (title, category, tags, size) is saved in `downloads/git/.meta/` beside it, so the library shows the index's title and tags.
- bjarneo's files come from its object storage (`GitRepository.mediaUrl`). Every other file comes from raw.githubusercontent.com.
- Progress is in `status().downloads`. A finished download lands on disk, and the git provider's watcher picks it up (ADR 0004).

### What is shown

- MP4s are left out. There is no video renderer yet (`KIND_BACKENDS.video` is null).
- The git remote lists the same image files as the local provider (`IMAGE_FILE_EXTENSIONS`). GIFs are listed and show their first frame, as ADR 0010 accepted. WebP is left out, because swaybg cannot read it without a loader most systems lack.

### Reachability

When GitHub cannot be reached, or answers 429 or 5xx, `status()` is `unavailable` with "GitHub can't be reached", and `browse` rejects. The outage lasts 30 seconds, doubling with each one in a row up to 5 minutes. When it ends, `remote.status` is announced and the Browse page tries again, as the Wallhaven remote does. A repository whose index is missing or unreadable is named in the status message, and the others keep working.

### The repository list

- `gitRepositories` in settings holds `GitRepository` entries. Both starter repositories are in `DEFAULT_GIT_REPOSITORIES`, with their index files and bjarneo's `mediaUrl`.
- Repositories are added and removed through `provider.mutate({ provider: 'git', action: { kind: 'add-repository' | 'remove-repository', slug } })`, beside the local provider's folder kinds (ADR 0011). A repository the user adds is saved as its slug alone. The remote then looks for `docs/manifest.json` and `wallpapers.json` on its default branch, and remembers which one it found.
- A settings reset keeps the list, as it keeps the local folders. Removing a repository keeps what was downloaded from it.

### Licences

Neither repository has a licence. The app never bundles, mirrors or hosts their images. It downloads one file when the user asks for it, for their own desktop, as a browser would, and shows each wallpaper's repository as its author so the source stays visible. Whether to ship the two as defaults is the owner's call; it is one line in `DEFAULT_GIT_REPOSITORIES`.

## Why

- **No clone.** dharmx/walls is 3.3 GB. The index is all the remote needs to browse.
- **One small copy.** Cutting the index down makes bjarneo's 34 MB file cheap to keep and to search, and the ETag makes a recheck nearly free.
- **Previews stay cheap.** A grid page is 48 previews of about 50 KB, not 48 full images of about 1 MB.
- **The same shapes as Wallhaven.** The download folder, the part file, the details beside it, the outage rules and the provider's watcher match the Wallhaven remote, so both read alike.
- **No new interface members.** Repositories are a `kind` of `provider.mutate`, `controls` is a getter, and the new event is an invalidation key.

## What we gave up

- **A third party for dharmx previews.** wsrv.nl sees the user's IP and which previews they load. Making previews in the app would have downloaded every full image anyway.
- **Only two index shapes.** A repository the user adds works only when it ships one of them. Others need a parser each.
- **bjarneo's images live outside GitHub.** If its storage moves, its `mediaUrl` default has to change.
- **Steam's filters on the Browse page.** Until the page draws `controls.filters` (JAG-196), Git's own filters reach it only through its home sections.

## Rejected

- **Cloning, or a sparse checkout.** Needs git on the machine and still downloads far more than the user picks.
- **The GitHub contents API.** 60 calls an hour without a token, and it has no titles, tags or sizes.
- **Loading full images in the grid.** About 48 MB a page for dharmx.
- **One remote per repository.** ADR 0001 decided one provider per kind of source.
