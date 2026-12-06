#!/usr/bin/env python3
"""Wallpaper Engine scene package (.pkg) reader and writer.

Layout (little endian, see docs/re/formats/pkg.md):

    u32  magic_len              always 8
    char magic[magic_len]       "PKGV" + 4 decimal digits, no terminator
    u32  entry_count
    entry_count times:
        u32  name_len
        char name[name_len]     UTF-8, forward slashes, no terminator
        u32  offset             relative to the end of the entry table
        u32  size
    u8   data[]                 file bodies, back to back, in table order

Usage:
    python3 -I pkg.py list    scene.pkg
    python3 -I pkg.py unpack  scene.pkg out_dir
    python3 -I pkg.py pack    in_dir scene.pkg [--version PKGV0023]
    python3 -I pkg.py stats   dir_or_pkg [...]
    python3 -I pkg.py verify  dir_or_pkg [...]   # byte-exact repack of every package
"""
import os
import struct
import sys
from collections import Counter

DEFAULT_VERSION = "PKGV0023"


class PkgError(Exception):
    pass


class Entry:
    __slots__ = ("name", "offset", "size")

    def __init__(self, name, offset, size):
        self.name = name
        self.offset = offset
        self.size = size


class Package:
    def __init__(self, version, entries, data_start, blob):
        self.version = version
        self.entries = entries
        self.data_start = data_start
        self._blob = blob

    def read(self, entry):
        start = self.data_start + entry.offset
        return self._blob[start:start + entry.size]


def _u32(blob, pos):
    if pos + 4 > len(blob):
        raise PkgError("truncated at 0x%x" % pos)
    return struct.unpack_from("<I", blob, pos)[0], pos + 4


def _string(blob, pos):
    length, pos = _u32(blob, pos)
    if pos + length > len(blob):
        raise PkgError("string overruns file at 0x%x" % pos)
    return blob[pos:pos + length], pos + length


def parse(blob):
    magic, pos = _string(blob, 0)
    if len(magic) != 8 or not magic.startswith(b"PKGV") or not magic[4:].isdigit():
        raise PkgError("bad magic %r" % magic)
    count, pos = _u32(blob, pos)
    entries = []
    for _ in range(count):
        name, pos = _string(blob, pos)
        offset, pos = _u32(blob, pos)
        size, pos = _u32(blob, pos)
        entries.append(Entry(name.decode("utf-8"), offset, size))
    for entry in entries:
        if pos + entry.offset + entry.size > len(blob):
            raise PkgError("entry %s overruns file" % entry.name)
    return Package(magic.decode("ascii"), entries, pos, blob)


def load(path):
    with open(path, "rb") as handle:
        return parse(handle.read())


def build(files, version=DEFAULT_VERSION):
    """files: iterable of (name, bytes) in the order they should be stored."""
    files = list(files)
    magic = version.encode("ascii")
    if len(magic) != 8 or not magic.startswith(b"PKGV"):
        raise PkgError("version must look like PKGV0023")
    head = [struct.pack("<I", len(magic)), magic, struct.pack("<I", len(files))]
    offset = 0
    for name, body in files:
        raw = name.replace("\\", "/").encode("utf-8")
        head.append(struct.pack("<I", len(raw)) + raw + struct.pack("<II", offset, len(body)))
        offset += len(body)
    return b"".join(head) + b"".join(body for _, body in files)


def _safe_join(root, name):
    target = os.path.normpath(os.path.join(root, name))
    if not (target + os.sep).startswith(os.path.normpath(root) + os.sep):
        raise PkgError("entry escapes output directory: %r" % name)
    return target


def unpack(path, out_dir):
    package = load(path)
    for entry in package.entries:
        target = _safe_join(out_dir, entry.name)
        os.makedirs(os.path.dirname(target), exist_ok=True)
        with open(target, "wb") as handle:
            handle.write(package.read(entry))
    return package


def pack(in_dir, out_path, version=DEFAULT_VERSION):
    files = []
    for root, dirs, names in os.walk(in_dir):
        dirs.sort()
        for name in sorted(names):
            full = os.path.join(root, name)
            with open(full, "rb") as handle:
                files.append((os.path.relpath(full, in_dir).replace(os.sep, "/"), handle.read()))
    with open(out_path, "wb") as handle:
        handle.write(build(files, version))
    return len(files)


def find_packages(paths):
    for path in paths:
        if os.path.isdir(path):
            for root, _, names in os.walk(path):
                for name in sorted(names):
                    if name.endswith(".pkg"):
                        yield os.path.join(root, name)
        else:
            yield path


def stats(paths):
    versions = Counter()
    extensions = Counter()
    notes = Counter()
    total = 0
    for path in find_packages(paths):
        try:
            package = load(path)
        except PkgError as error:
            print("FAIL %s: %s" % (path, error))
            notes["parse failures"] += 1
            continue
        total += 1
        versions[package.version] += 1
        expected = 0
        for entry in package.entries:
            extensions[os.path.splitext(entry.name)[1].lower()] += 1
            if entry.offset != expected:
                notes["entries not back to back"] += 1
            expected = entry.offset + entry.size
            if "\\" in entry.name:
                notes["names with backslash"] += 1
        if package.data_start + expected != len(package._blob):
            notes["trailing or missing bytes"] += 1
    print("packages: %d" % total)
    print("versions: %s" % dict(sorted(versions.items())))
    print("entry extensions: %s" % dict(extensions.most_common()))
    print("anomalies: %s" % dict(notes))


def verify(paths):
    ok = bad = 0
    for path in find_packages(paths):
        with open(path, "rb") as handle:
            blob = handle.read()
        package = parse(blob)
        rebuilt = build(((e.name, package.read(e)) for e in package.entries), package.version)
        if rebuilt == blob:
            ok += 1
        else:
            bad += 1
            print("MISMATCH %s" % path)
    print("byte-exact repack: %d ok, %d different" % (ok, bad))
    return bad == 0


def main(argv):
    if len(argv) < 2:
        print(__doc__)
        return 2
    command, args = argv[0], argv[1:]
    if command == "list":
        package = load(args[0])
        print("%s, %d entries, data starts at 0x%x" % (package.version, len(package.entries), package.data_start))
        for entry in package.entries:
            print("%10d  %10d  %s" % (entry.offset, entry.size, entry.name))
    elif command == "unpack":
        package = unpack(args[0], args[1])
        print("unpacked %d files (%s)" % (len(package.entries), package.version))
    elif command == "pack":
        version = DEFAULT_VERSION
        if "--version" in args:
            version = args[args.index("--version") + 1]
        print("packed %d files" % pack(args[0], args[1], version))
    elif command == "stats":
        stats(args)
    elif command == "verify":
        return 0 if verify(args) else 1
    else:
        print(__doc__)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
