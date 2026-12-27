# 11. Local folders are read in place, and added through `provider.mutate`

Status: accepted, 2026-11-30. Builds on ADRs 0001, 0008 and 0010. Issues: JAG-73, JAG-228.

Note, 2026-12-27: the code now calls a backend a host program (`HostProgramService` in `src/main/services/host-programs/`, `HostProgram`, `HostProgramState`, `missing-host-program`, ...). This ADR keeps the names it was written with.

## Context

JAG-228 lets users bring their own images into the library. ADR 0001 already decided the outline: one `local` provider reads every folder the user adds, in place; the list of folders lives in settings; there is no collection table, because a wallpaper's id says which folder it came from. It left open how a folder is added, what adding a single file means, what removing does to files the app does not own, and how far a scan reaches.

## Decision

### The folder list

- The `localFolders` setting holds absolute paths, without a trailing slash. Nothing else is changed: a folder's name can end in a space, so main never trims a path. Only the Settings box trims what is typed into it. `settings.get` returns it, and a settings reset keeps it: it is the library, not a preference.
- It changes only through `provider.mutate({ provider: 'local', action: { kind: 'add-folder' | 'remove-folder', path } })`, never `settings.update`, so every path is checked once, in main.
- `IProvider.mutate` takes the two folder kinds beside `remove` (`FolderAction` in `packages/contracts/src/provider.ts`). The RPC handler hands a folder action to the provider and a backend action to its backends. Steam refuses folder actions. No interface gains a member.

### Adding

- A path must be absolute or start with `~`. A folder is added as it is; **a file adds the folder it is in.** A path with nothing there is refused with a message. Adding a folder already in the list succeeds and changes nothing.
- Nothing is copied or moved. The images stay where they are, and the app writes nothing into the folder.

### Reading

- A scan lists every image in each folder and the folders below them, up to 8 levels deep, skipping names that start with a dot, links to folders, and files the user cannot read. An image is a file whose extension is in `IMAGE_FILE_EXTENSIONS` (`.jpg`, `.jpeg`, `.png`, `.bmp`, `.gif`, `.webp`). swaybg draws the first five through gdk-pixbuf's default loaders; ADR 0013 covers WebP.
- Each image is a `Wallpaper` with `kind: 'image'` and `type: 'image'`. Its `id`, `path` and `thumbnail` are its file's absolute path, so its key is `local:/home/me/Pictures/sea.png`. Its title is the file name without the extension; its author is the name of the folder it is in. An image under two added folders, such as a folder and its parent, is listed once.
- The provider watches every folder the scan read, each on its own. When one changes it drops its scan and announces `wallpaper.getWallpapers`, as Steam does; the next scan watches any new folder. It does not use Node's recursive watch, which on Linux also watches every file and throws past the watcher's error handler on a file the user cannot read. A scan is also remembered for `CACHE_TTL` at most.
- Status is `unavailable` with no folders, or when no folder can be read; `ready` otherwise, naming any folder it cannot read in its message. One status covers every folder (ADR 0001).

### Removing

- `remove-folder` stops reading the folder. Its images leave the library at the next scan (`on_disk` 0); their files are untouched.
- `remove` of one image moves its file to the desktop's trash (`shell.trashItem`), and only for an image the last scan found. ADR 0001 said the local provider deletes the file; the trash keeps that meaning and can be undone.

## Why

- **In place is what users expect of a folder.** Their images are already organised on disk; a copy would double the space and drift from the original.
- **One verb for "change what this provider reads".** `provider.mutate` already acts on a provider as a whole, and the Configure dialog that lists the folders also installs swaybg through it.
- **The setting stays the one list.** A file entry would make the list hold two kinds of thing, and a file without its folder would need its own watch and status. Adding its folder keeps one rule, and the user can remove the folder again.
- **Paths as ids need no table.** The id is stable as long as the file stays put, which is the same promise the library makes for Steam folders.

## What we gave up

- **Picking one file brings its neighbours.** A user who picks one image from a busy folder gets the whole folder.
- **A moved or renamed file is a new wallpaper.** Its overrides and history stay with the old id.
- **No thumbnails.** The grid loads each image at full size.
- **Deep folders are cut off** at 8 levels, so adding `~` stays bounded.
- **Removing an image changes the user's disk.** It goes to the trash, so it can be brought back, but it leaves its folder.

## Rejected

- **Copying imports into an app folder.** Doubles disk use, and the app would own files the user thinks of as theirs.
- **A collection table.** ADR 0001 rejected it; the id already names the folder.
- **Folder kinds as their own RPC, or `settings.update({ localFolders })`.** A second way to write the list, or one with no place to check a path.
- **Files and folders both in the list.** See "Why".

## Build order

- JAG-228: this change, with a minimal Local folders section in Settings.
- The Providers screen (#186): the Configure dialog lists `localFolders` and calls the same two kinds, and Settings' stopgap section goes away.
