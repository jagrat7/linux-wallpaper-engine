# `.pkg` scene package

Wallpaper Engine 2.8.52. Reference implementation: [`dev/re/tools/pkg.py`](../../../dev/re/tools/pkg.py) (list, unpack, pack, census).

## Where this comes from

| Source | What it gave |
| --- | --- |
| `wallpaper64.exe` `FUN_1402727a0` | The engine's package opener: header, entry table, version limit, lower-casing |
| `wallpaper64.exe` `FUN_14026fff0` | The file open routine that looks a path up in the package |
| `wallpaperui.exe` string `PKGV0024` | The UI process is the only binary that contains a `PKGV` magic, so it is the writer |
| 159 workshop packages (`scene.pkg` and `gifscene.pkg`, versions 1 to 24) | `pkg.py verify` rebuilds every one byte for byte from its parsed entries |

## Layout

Little endian, no padding.

```
u32   magic_len            8
char  magic[magic_len]     "PKGV" + 4 decimal digits, no NUL
u32   entry_count
entry[entry_count]:
    u32   name_len
    char  name[name_len]   path with forward slashes, no NUL, UTF-8
    u32   offset           from the first byte after the entry table
    u32   size
u8    data[]               file bodies
```

Facts from the 159 real packages:

- Bodies are stored back to back in table order, with no gaps and nothing after the last one. Offsets are therefore the running sum of the sizes. The reader does not need that: it adds the table's end position to each offset.
- No compression, no checksums, no directory entries.
- Names are relative paths such as `scene.json`, `materials/foo.tex`, `shaders/effects/blur.frag`. Not sorted. None contains a backslash.
- Entry types seen: `.json` 4,689, `.tex` 1,776, `.vert` 1,109, `.frag` 1,109, `.mp3` 88, `.otf` 80, `.mdl` 67, `.ttf` 48, `.wav` 2, `.flac` 1.

## How the engine reads it

From `FUN_1402727a0`:

1. Reads the length-prefixed magic. If it is at least 5 characters long it takes `atoi(magic + 4)` as the version. **The letters `PKGV` are not checked.**
2. If the version is 25 or higher it logs `Cannot open %s, version %i not supported.` and returns 2, which the caller turns into the "package version" error balloon. So 2.8.52 reads `PKGV0001` to `PKGV0024`. A missing file returns 1 (`VFS missing file: %s`).
3. Reads `entry_count` entries. A name longer than 2,048 bytes is not read at all (the entry gets an empty name), which would desynchronize the rest of the table.
4. Lower-cases every name (`tolower` per byte) and stores `offset`, `size` in a hash map. Lookups lower-case the requested path too, so **paths inside a package are case-insensitive**.
5. Adds the current stream position (end of the table) to every offset.

An entry with size 0 is treated as absent: the open routine only uses the package when `size > 0`, otherwise it falls through to the directories (see `docs/re/native.md`, path resolution).

## Versions

The digits are not a container revision: the layout is identical from `PKGV0001` to `PKGV0024`. The number tracks the engine build that wrote the package, and the only thing the reader does with it is refuse packages from a newer build. `wallpaperui.exe` 2.8.52 writes `PKGV0024`.

Counts in the sample: 0001 x7, 0002 x3, 0005 x1, 0006 x3, 0009 x3, 0011 x1, 0012 x5, 0013 x2, 0014 x2, 0015 x2, 0016 x2, 0017 x5, 0018 x8, 0019 x6, 0020 x11, 0021 x26, 0022 x19, 0023 x38, 0024 x15.

## Writing one

`pkg.py pack <dir> <out.pkg>` walks a directory in sorted order and writes the layout above. Round trip checked: unpack a real package, pack the directory, and the parsed entries and bodies are equal (order differs because real packages are not sorted).

`resourcecompiler64.exe` accepts a `-pkg` switch and prints "package encoder", but the mode does nothing and exits with -1 (`FUN_140064fa0`: mode 3 has no branch). Packages are produced by `wallpaperui.exe` when a project is published.

## Not confirmed

- The order in which `wallpaperui.exe` writes entries (it is not alphabetical; it looks like dependency discovery order starting from `scene.json` or an effect).
- Whether the engine depends on any order. Nothing in the reader does.
