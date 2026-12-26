"""List or unpack the PKGV file table used by Workshop scene packages."""

import argparse
import os
from pathlib import Path, PurePosixPath
import re
import struct


class Package:
    def __init__(self, stream):
        self.stream = stream
        self.length = os.fstat(stream.fileno()).st_size
        self.version = self.read_string()
        if not re.fullmatch(r"PKGV[0-9]{4}", self.version):
            raise ValueError(f"Unexpected package header {self.version!r}")
        count = self.read_uint32()
        if count > (self.length - stream.tell()) // 12:
            raise ValueError(f"File count {count} cannot fit in the package")
        self.count = count
        self.duplicates = []
        self.entries = {}
        for _ in range(count):
            name = self.read_string().replace("\\", "/")
            path = PurePosixPath(name)
            if (not path.parts or path.is_absolute() or ".." in path.parts
                    or ":" in name or "\0" in name):
                raise ValueError(f"Unsafe package path {name!r}")
            entry = self.read_uint32(), self.read_uint32()
            if str(path) in self.entries:
                self.duplicates.append(str(path))
            self.entries.setdefault(str(path), entry)
        self.data_offset = stream.tell()
        for name, (offset, size) in self.entries.items():
            if self.data_offset + offset + size > self.length:
                raise ValueError(f"Entry outside package: {name}")

    def read_exactly(self, size):
        if size > self.length - self.stream.tell():
            raise ValueError("Truncated package")
        data = self.stream.read(size)
        if len(data) != size:
            raise ValueError("Truncated package")
        return data

    def read_uint32(self):
        return struct.unpack("<I", self.read_exactly(4))[0]

    def read_string(self):
        return self.read_exactly(self.read_uint32()).decode("utf-8")

    def read(self, name):
        offset, size = self.entries[name]
        self.stream.seek(self.data_offset + offset)
        return self.read_exactly(size)

    def unpack(self, destination):
        destination = destination.resolve()
        for name, (offset, size) in self.entries.items():
            path = destination / name
            if not path.resolve().is_relative_to(destination):
                raise ValueError(f"Entry escapes destination: {name}")
            path.parent.mkdir(parents=True, exist_ok=True)
            self.stream.seek(self.data_offset + offset)
            with path.open("xb") as output:
                while size:
                    data = self.read_exactly(min(size, 2**20))
                    output.write(data)
                    size -= len(data)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("package", type=Path)
    parser.add_argument("--extract-to", type=Path)
    args = parser.parse_args()
    try:
        with args.package.open("rb") as stream:
            archive = Package(stream)
            if args.extract_to is None:
                print(f"{archive.version}, data begins at {archive.data_offset}")
                for name, (offset, size) in archive.entries.items():
                    print(f"{offset:12} {size:12}  {name}")
            for name in archive.duplicates:
                print(f"Duplicate path retained from first entry: {name}")
            if args.extract_to is not None:
                archive.unpack(args.extract_to)
    except (OSError, ValueError) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
