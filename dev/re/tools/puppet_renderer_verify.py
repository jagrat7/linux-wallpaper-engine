"""Compile a native multi-clip fixture and verify real renderer parsing and skinning.

Run renderer-fork.sh probe first, then python3 -I -B dev/re/tools/puppet_renderer_verify.py
<puppet_probe.py fixture-directory> [unpacked-corpus-directory]. Evidence stays in dev/re/out/.
"""
import copy
import json
from pathlib import Path
import shutil
import struct
import subprocess
import sys
import tempfile

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import mdl
import puppet_probe


def verify(fixtures, corpus_dir=None):
    out = Path(tempfile.mkdtemp(prefix="renderer-bounded-", dir=HERE.parent / "out"))
    for folder in ("models", "materials"):
        (out / folder).mkdir()
    for path in (fixtures / "materials").iterdir():
        if path.is_file():
            shutil.copy2(path, out / "materials" / path.name)
    source = json.loads((fixtures / "models/animation-combined.json").read_text())
    source["animations"][0]["name"] = "MDLS0001 MDLA0006 tail"
    second = copy.deepcopy(source["animations"][0])
    second.update(id=0x100000065, name="Second")
    source["animations"].append(second)
    source["puppet"]["bones"][0]["name"] = "MDLS0001 MDLA0006 bone"
    native = puppet_probe.compile_source(source, "multi-tail", out.resolve())
    assert native.returncode == 0, native.stdout
    base = (out / "models/multi-tail.mdl").read_bytes()
    parsed = mdl.parse(base)
    animation = next(s for s in parsed["sections"] if s["tag"] == "MDLA0006")
    assert [a["id"] for a in animation["animations"]] == [101, 0x100000065]
    source["animations"][1]["id"] = 202
    source["animations"][1]["bones"][0]["origin"]["c0"][-1]["value"] = 40
    native = puppet_probe.compile_source(source, "multi-tail-playback", out.resolve())
    assert native.returncode == 0, native.stdout
    rows = [(out / "models/multi-tail-playback.mdl", True)]

    def case(name, data, valid):
        path = out / "models" / f"{name}.mdl"
        path.write_bytes(data)
        rows.append((path, valid))

    case("native-multi-tail", base, True)
    skeleton = next(s for s in parsed["sections"] if s["tag"] == "MDLS0004")
    reader = mdl.Reader(base, skeleton["offset"], skeleton["end"])
    reader.u32()
    reader.cstring()
    reader.u32()
    parent_offset = reader.offset
    reader.i32()
    matrix_offset = reader.offset + 4
    reader = mdl.Reader(base, animation["offset"], animation["end"])
    reader.u32()
    reader.u64()
    reader.cstring()
    reader.cstring()
    fps_offset = reader.offset
    reader.floats(1)
    frames_offset = reader.offset
    mutations = [
        ("negative-parent", parent_offset, "<i", -2),
        ("forward-parent", parent_offset, "<i", 0),
        ("nan-matrix", matrix_offset, "<f", float("nan")),
        ("section-end", animation["offset"] - 4, "<I", len(base) + 1),
        ("huge-frames", frames_offset, "<I", 0xffffffff),
        ("huge-channels", frames_offset + 8, "<I", 0xffffffff),
        ("nan-key", animation["animations"][0]["tracks"][0]["offset"], "<f", float("nan")),
        ("infinite-fps", fps_offset, "<f", float("inf")),
    ]
    for name, offset, fmt, value in mutations:
        data = bytearray(base)
        struct.pack_into(fmt, data, offset, value)
        case(name, data, False)
    data = bytearray(base)
    data[matrix_offset:matrix_offset + 64] = bytes(64)
    case("singular-matrix", data, False)
    mesh = parsed["meshes"][0]
    index_offset = next(offset for name, offset, _ in mesh["layout"] if name == "blend_indices")
    data = bytearray(base)
    struct.pack_into("<I", data, mesh["vertex_offset"] + index_offset, 0xffffffff)
    case("weighted-bone-index", data, False)
    data = bytearray(base)
    struct.pack_into("<I", data, mesh["vertex_offset"] + index_offset + 4, 0xffffffff)
    case("unweighted-bone-index", data, True)
    data = bytearray(base)
    second_id = base.index(struct.pack("<Q", 0x100000065) + b"Second\0", animation["offset"])
    struct.pack_into("<Q", data, second_id, 101)
    case("duplicate-clip-id", data, False)

    def replace_skeleton(version, body):
        pieces = [base[:parsed["sections"][0]["offset"] - 13]]
        length = len(pieces[0])
        for section in parsed["sections"]:
            is_skeleton = section["tag"].startswith("MDLS")
            tag = f"MDLS{version:04d}" if is_skeleton else section["tag"]
            payload = body if is_skeleton else base[section["offset"]:section["end"]]
            length += 13 + len(payload)
            pieces.append(tag.encode() + b"\0" + struct.pack("<I", length) + payload)
        return b"".join(pieces) + b"\0"

    reader = mdl.Reader(base, skeleton["offset"], skeleton["end"])
    count = reader.u32()
    for _ in range(count):
        reader.cstring()
        reader.u32()
        reader.i32()
        reader.blob()
        reader.cstring()
    bone_body = base[skeleton["offset"]:reader.offset]
    for version in (2, 3, 4):
        tail = (struct.pack("<HBII", 0, 0, 0, 0) + bytes(2 + (version == 3))
                if version != 4 else base[reader.offset:skeleton["end"]])
        body = bone_body + tail
        case(f"skeleton-v{version}", replace_skeleton(version, body), True)
        case(f"skeleton-v{version}-truncated-tail", replace_skeleton(version, body[:-1]), False)
        case(f"skeleton-v{version}-extra-tail", replace_skeleton(version, body + b"x"), False)
        if version != 4:
            broken = bytearray(body)
            struct.pack_into("<I", broken, len(bone_body) + 3, 0x40000000)
            case(f"skeleton-v{version}-huge-blends", replace_skeleton(version, broken), False)
    case("missing-terminator", base[:-1], False)
    case("nonzero-padding", base + b"x", False)
    for size in (0, 4, 8, 9, 20, parsed["meshes"][0]["vertex_offset"] + 12,
                 skeleton["offset"] + 4, animation["offset"] + 8):
        case(f"truncated-{size}", base[:size], False)
    for name in ("linear", "animation-disabled", "morph-position", "morph-animated"):
        rows.append((fixtures / "models" / f"{name}.mdl", True))
    corpus = []
    if corpus_dir:
        for path in sorted(corpus_dir.rglob("*.mdl")):
            model = mdl.parse(path.read_bytes())
            supported = any(s["tag"].startswith("MDLS") for s in model["sections"])
            corpus.append((path, supported))
    rows += corpus
    probe = subprocess.run([
        str(HERE.parent / "out/puppet-renderer-probe"), *[str(p) for p, _ in rows],
    ], capture_output=True, text=True, timeout=30)
    assert probe.returncode == 0, probe.stderr
    results = json.loads(probe.stdout)
    assert len(results) == len(rows)
    for row, (_, valid) in zip(results, rows):
        assert row["parsed"] == valid, row
        if valid:
            assert row["finite"], row
        if row["file"].endswith("native-multi-tail.mdl"):
            assert [a["id"] for a in row["animation_clips"]] == [101, 0x100000065], row
        if row["file"].endswith("animation-disabled.mdl"):
            assert row["maximum_displacement"] == 0, row
        if row["file"].endswith("linear.mdl"):
            assert row["maximum_displacement"] == 20, row
    corpus_results = results[-len(corpus):] if corpus else []
    for row in corpus_results:
        model = mdl.parse(Path(row["file"]).read_bytes())
        if not row["parsed"]:
            continue
        skeleton = next(s for s in model["sections"] if s["tag"].startswith("MDLS"))
        assert row["bones"] == len(skeleton["bones"]), row
        animation = next((s for s in model["sections"] if s["tag"].startswith("MDLA")), None)
        if animation:
            assert [a["id"] for a in row["animation_clips"]] == [a["id"] for a in animation["animations"]], row
    (out / "results.json").write_text(json.dumps(results, indent=2) + "\n")
    return {"passed": len(results), "corpus": len(corpus),
            "animated": sum(r.get("has_animation", False) for r in corpus_results), "output": str(out)}


if __name__ == "__main__":
    if len(sys.argv) not in (2, 3):
        raise SystemExit(__doc__)
    print(json.dumps(verify(Path(sys.argv[1]).resolve(), Path(sys.argv[2]) if len(sys.argv) == 3 else None)))
