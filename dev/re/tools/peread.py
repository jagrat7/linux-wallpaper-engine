#!/usr/bin/env python3
"""Read bytes or strings at a virtual address of a PE file.

Usage: python3 -I peread.py file.exe <hex va> [length] [--wide|--ascii|--hex]
"""
import struct
import sys


def sections(blob):
    pe = struct.unpack_from("<I", blob, 0x3C)[0]
    count = struct.unpack_from("<H", blob, pe + 6)[0]
    optional_size = struct.unpack_from("<H", blob, pe + 20)[0]
    magic = struct.unpack_from("<H", blob, pe + 24)[0]
    base = struct.unpack_from("<Q" if magic == 0x20B else "<I", blob, pe + 24 + (24 if magic == 0x20B else 28))[0]
    table = pe + 24 + optional_size
    result = []
    for index in range(count):
        entry = table + index * 40
        vsize, vaddr, rsize, raw = struct.unpack_from("<IIII", blob, entry + 8)
        result.append((base + vaddr, max(vsize, rsize), raw, rsize))
    return result


def offset_of(blob, va):
    for start, size, raw, rsize in sections(blob):
        if start <= va < start + size and va - start < rsize:
            return raw + va - start
    raise SystemExit("address %x is not file backed" % va)


def main(argv):
    blob = open(argv[0], "rb").read()
    va = int(argv[1], 16)
    mode = "--hex"
    length = 64
    for arg in argv[2:]:
        if arg.startswith("--"):
            mode = arg
        else:
            length = int(arg, 0)
    start = offset_of(blob, va)
    if mode == "--wide":
        end = start
        while blob[end:end + 2] != b"\0\0":
            end += 2
        print(blob[start:end].decode("utf-16le"))
    elif mode == "--ascii":
        print(blob[start:blob.index(b"\0", start)].decode("latin-1"))
    else:
        chunk = blob[start:start + length]
        for row in range(0, len(chunk), 16):
            part = chunk[row:row + 16]
            print("%x  %-48s %s" % (va + row, part.hex(" "), "".join(chr(c) if 32 <= c < 127 else "." for c in part)))


if __name__ == "__main__":
    main(sys.argv[1:])
