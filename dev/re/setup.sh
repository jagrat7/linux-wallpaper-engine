#!/bin/bash
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
node_dir=${WE_RE_NODE_DIR:-$HOME/.local/share/mise/installs/node/26.14.0/bin}
export PATH=$node_dir:$PATH
python3 -I -B - "$here/out" <<'PY'
import hashlib
import pathlib
import sys
import tarfile
import urllib.request
import zipfile

root = pathlib.Path(sys.argv[1])
archives = [
    ("ghidra12.2", "ghidra_12.2_PUBLIC_20261016.zip",
     "https://github.com/NationalSecurityAgency/ghidra/releases/download/Ghidra_12.2_build/",
     "2c2cd776db3c1f6a097ba418922378ac3649cadd5e844a6f5f088ae628a7be67"),
    ("jdk25", "OpenJDK25U-jdk_x64_linux_hotspot_25.0.5.1_2.tar.gz",
     "https://github.com/adoptium/temurin25-binaries/releases/download/jdk-25.0.5.1%2B2/",
     "760f91b22c3efc9bd1b64ff950598231be82928cc807e30691a0e7a2995a62c0"),
]
for folder, filename, url, digest in archives:
    target = root / folder
    target.mkdir(parents=True, exist_ok=True)
    archive = target / filename
    if not archive.exists():
        print("Downloading", filename, flush=True)
        urllib.request.urlretrieve(url + filename, archive)
    with archive.open("rb") as handle:
        actual = hashlib.file_digest(handle, "sha256").hexdigest()
    if actual != digest:
        raise SystemExit(f"Checksum mismatch: {archive}")
    if filename.endswith(".zip"):
        with zipfile.ZipFile(archive) as source:
            source.extractall(target)
            for entry in source.infolist():
                mode = (entry.external_attr >> 16) & 0o777
                if mode:
                    (target / entry.filename).chmod(mode)
    else:
        with tarfile.open(archive) as source:
            prefix = source.getmembers()[0].name.split("/")[0]
            source.extractall(target, filter="data")
        link = target / "current"
        if not link.exists():
            link.symlink_to(prefix)
    print("Verified", filename, flush=True)
PY
npm install --prefix "$here/out/rea" --cache "$here/out/npm-cache" --ignore-scripts --no-audit --no-fund --save-exact rea-agents@7.0.0
"$here/rea.sh" --version
