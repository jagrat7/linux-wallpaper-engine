"""Count the on-disk JSON shapes in Wallpaper Engine projects and assets."""

import argparse
from collections import Counter, defaultdict
import json
from pathlib import Path, PurePosixPath
import re
import runpy

Package = runpy.run_path(str(Path(__file__).with_name("scene_pkg.py")))["Package"]

ROOT = Path(__file__).resolve().parents[3]
STEAM = Path.home() / ".local/share/Steam/steamapps"
PATH_FIELDS = {
    "properties", "scriptproperties",
    "userproperties", "texturesbyname", "defines", "localization",
}
ENUM_FIELDS = {
    "alignment", "anchor", "animationmode", "approved", "blending", "blockalign",
    "camera", "command", "contentrating", "cullmode", "depthtest", "depthwrite",
    "format", "group", "horizontalalign", "interpolation", "light", "mode",
    "performance", "playbackmode", "ratingsex", "ratingviolence", "shape",
    "type", "version", "verticalalign", "visibility",
}
TAGGED_ARRAYS = {"emitter", "initializer", "operator", "renderer"}
JSON_TOKENS = re.compile(r'"(?:[^"\\]|\\.)*"|//[^\r\n]*|/\*.*?\*/', re.S)
TRAILING_COMMAS = re.compile(r'"(?:[^"\\]|\\.)*"|,(?=\s*[}\]])', re.S)
VECTOR_STRING = re.compile(
    r"[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?"
)
OBJECT_KEYS = (
    "image", "particle", "sound", "text", "light", "model", "group", "composition",
    "shape", "sprite", "camera",
)
UTILITY_LAYERS = {
    "composelayer": "composition", "composelayer_depthtest": "composition",
    "fullscreenlayer": "fullscreen", "projectlayer": "project-layer",
    "solidlayer": "solid-layer", "solidlayer_depthtest": "solid-layer",
}


def entries(value):
    return value.items() if isinstance(value, dict) else ()


def child(value, key):
    return value.get(key) if isinstance(value, dict) else None


def shape(value):
    if value is None:
        return "null"
    if isinstance(value, bool):
        return str(value).lower()
    if isinstance(value, int):
        return "integer"
    if isinstance(value, float):
        return "number"
    if isinstance(value, dict):
        if not value:
            return "empty object"
        if "value" in value:
            modifiers = sorted(value.keys() & {"animation", "script", "user"})
            if modifiers:
                return "object (" + " + ".join(["value", *modifiers]) + ")"
        return "object"
    if isinstance(value, list):
        return "array" if value else "empty array"
    if not value:
        return "empty string"
    parts = value.split()
    if 1 <= len(parts) <= 16 and all(map(VECTOR_STRING.fullmatch, parts)):
        return f"numeric string ({len(parts)})"
    if value.lstrip().startswith(("'use strict'", '"use strict"', "export ")):
        return "script string"
    return "string"


def pointer_segment(key):
    return key.replace("~", "~0").replace("/", "~1")


def load_json(data):
    data = data.decode("utf-8-sig")
    try:
        return json.loads(data), False
    except json.JSONDecodeError:
        stripped = JSON_TOKENS.sub(
            lambda match: " " if match[0].startswith("/") else match[0], data
        )
        stripped = TRAILING_COMMAS.sub(
            lambda match: "" if match[0] == "," else match[0], stripped
        )
        return json.loads(stripped), True


class Survey:
    def __init__(self):
        self.documents = defaultdict(Counter)
        self.fields = defaultdict(lambda: defaultdict(Counter))
        self.literals = defaultdict(lambda: defaultdict(Counter))
        self.manifest_types = defaultdict(Counter)
        self.scene_files = defaultdict(Counter)
        self.packages = Counter()
        self.duplicate_package_entries = {}
        self.failures = []
        self.relaxed_json = defaultdict(list)
        self.id_checks = defaultdict(Counter)
        self.unclassified_keys = Counter()
        self.object_signatures = Counter()

    def record(self, category, value, source):
        self.documents[category][source] += 1
        self.walk(category, "", value)

    def walk(self, category, path, value):
        if path:
            self.fields[category][path][shape(value)] += 1
        field = path.rsplit("/", 1)[-1].lower()
        if (field in ENUM_FIELDS or path == "/tags/[]") and isinstance(value, (str, int, float, bool)):
            literal = value if isinstance(value, str) else json.dumps(value)
            if len(literal) <= 100:
                self.literals[category][path][literal] += 1
        if isinstance(value, dict):
            for key, item in value.items():
                segment = "*" if field in PATH_FIELDS else pointer_segment(key)
                self.walk(category, f"{path}/{segment}", item)
        elif isinstance(value, list):
            for item in value:
                self.walk(category, f"{path}/[]", item)
                if field in TAGGED_ARRAYS and isinstance(child(item, "name"), str):
                    name = pointer_segment(item["name"])
                    self.walk(category, f"{path}/@{name}", item)

    def process(self, source, path, value):
        name = path.name
        if name == "project.json":
            self.record("project", value, source)
            kind = child(value, "type")
            self.manifest_types[source][kind if isinstance(kind, str) else "(missing)"] += 1
            general = child(value, "general")
            for _, prop in entries(child(general, "properties")):
                prop_type = child(prop, "type")
                prop_type = prop_type if isinstance(prop_type, str) else "(missing)"
                self.record(f"property:{prop_type}", prop, source)
        elif (
            isinstance(value, dict)
            and "objects" in value
            and ("general" in value or "camera" in value or name.endswith("scene.json"))
        ):
            self.record("scene", value, source)
            self.scene_files[source][name] += 1
            self.check_ids(source, value)
            if isinstance(value["objects"], list):
                for obj in value["objects"]:
                    kinds = [key for key in OBJECT_KEYS if child(obj, key) is not None]
                    self.object_signatures["+".join(kinds) or "(none)"] += 1
                    if not kinds:
                        kinds = ["unclassified"]
                        self.unclassified_keys.update(key for key, _ in entries(obj))
                    image = child(obj, "image")
                    if isinstance(image, str) and image.startswith("models/util/"):
                        role = UTILITY_LAYERS.get(PurePosixPath(image).stem)
                        if role is not None:
                            self.record(f"image-role:{role}", obj, source)
                    for kind in kinds:
                        self.record(f"object:{kind}", obj, source)
        elif name == "effect.json":
            self.record("effect", value, source)
        elif "models" in path.parts:
            self.record("model", value, source)
        elif "materials" in path.parts:
            self.record("material", value, source)
        elif "particles" in path.parts and isinstance(value, dict):
            self.record("particle", value, source)

    def check_ids(self, source, scene):
        objects = scene["objects"]
        if not isinstance(objects, list):
            return
        checks = self.id_checks[source]
        objects = [obj for obj in objects if isinstance(obj, dict)]
        ids = [obj["id"] for obj in objects if type(obj.get("id")) is int]
        unique = set(ids)
        checks["scenes"] += 1
        checks["objects"] += len(objects)
        checks["integer_object_ids"] += len(ids)
        checks["duplicate_object_ids"] += len(ids) - len(unique)
        checks["nonpositive_object_ids"] += sum(i <= 0 for i in ids)
        if ids:
            checks["scenes_with_smallest_id_1"] += min(ids) == 1
            checks["scenes_with_smallest_id_2"] += min(ids) == 2
            contiguous = len(unique) == max(ids) - min(ids) + 1
            checks["scenes_with_gaps_in_object_ids"] += not contiguous
            checks["scenes_with_object_ids_out_of_order"] += ids != sorted(ids)
        for obj in objects:
            if type(obj.get("parent")) is int:
                checks["parent_references"] += 1
                checks["parent_ids_missing_from_scene"] += obj["parent"] not in unique
            if isinstance(obj.get("dependencies"), list):
                for dep in obj["dependencies"]:
                    if type(dep) is int:
                        checks["dependency_references"] += 1
                        checks["dependency_ids_missing_from_scene"] += dep not in unique

    def json_file(self, source, path, label, read):
        try:
            value, relaxed = load_json(read())
        except (OSError, ValueError) as error:
            self.failures.append({"source": source, "file": label, "error": str(error)})
            return
        if relaxed:
            self.relaxed_json[source].append(label)
        self.process(source, path, value)

    def directory(self, source, directory, *, manifests_only=False):
        pattern = "project.json" if manifests_only else "*.json"
        for path in sorted(directory.rglob(pattern)):
            relative = path.relative_to(directory)
            if source.startswith("assets/"):
                relative = PurePosixPath(source) / relative
            self.json_file(source, relative, str(relative), path.read_bytes)

    def workshop(self, directory):
        self.directory("workshop", directory, manifests_only=True)
        for manifest in sorted(directory.glob("*/project.json")):
            try:
                info, _ = load_json(manifest.read_bytes())
            except (OSError, ValueError):
                continue
            kind = child(info, "type")
            if isinstance(kind, str) and kind.lower() in {"video", "web"}:
                continue
            folder = manifest.parent
            for path in sorted(folder.rglob("*.json")):
                if path.name != "project.json":
                    relative = path.relative_to(directory)
                    self.json_file("workshop", relative, str(relative), path.read_bytes)
            for path in sorted(folder.glob("*.pkg")):
                label = str(path.relative_to(directory))
                self.package(path, label)

    def package(self, path, label):
        try:
            with path.open("rb") as stream:
                archive = Package(stream)
                self.packages[archive.version] += 1
                if archive.duplicates:
                    self.duplicate_package_entries[label] = archive.duplicates
                for name in sorted(archive.entries):
                    if name.lower().endswith(".json"):
                        self.json_file(
                            "workshop", PurePosixPath(name), f"{label}:{name}",
                            lambda: archive.read(name),
                        )
        except (OSError, ValueError) as error:
            self.failures.append({"source": "workshop", "file": label, "error": str(error)})

    def write(self, output, version):
        output.mkdir(parents=True, exist_ok=True)
        categories = {}
        for category, documents in sorted(self.documents.items()):
            fields = {
                path: {"shapes": counts, **(
                    {"literals": self.literals[category][path]}
                    if path in self.literals[category] else {}
                )}
                for path, counts in sorted(self.fields[category].items())
            }
            categories[category] = {
                "total": documents.total(), "by_source": documents, "fields": fields,
            }

        data = {
            "wallpaper_engine_version": version,
            "manifest_types_by_source": self.manifest_types,
            "scene_filenames_by_source": self.scene_files,
            "workshop_package_versions": self.packages,
            "duplicate_package_entries": self.duplicate_package_entries,
            "scene_id_checks_by_source": self.id_checks,
            "unclassified_object_keys": self.unclassified_keys,
            "object_discriminator_signatures": self.object_signatures,
            "read_failures": self.failures,
            "relaxed_json_files": self.relaxed_json,
            "categories": categories,
        }
        (output / "scene-frequency.json").write_text(
            json.dumps(data, ensure_ascii=False, indent=2, sort_keys=True) + "\n",
            encoding="utf-8",
        )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--installation", type=Path, default=STEAM / "common/wallpaper_engine")
    parser.add_argument("--workshop", type=Path, default=STEAM / "workshop/content/431960")
    parser.add_argument("--output", type=Path, default=ROOT / "docs/re/data")
    args = parser.parse_args()

    survey = Survey()
    version = json.loads((args.installation / "version.json").read_text(encoding="utf-8-sig"))
    for source in ("defaultprojects", "templates", "myprojects"):
        survey.directory(source, args.installation / "projects" / source)
    for folder in sorted((args.installation / "assets").iterdir()):
        if folder.is_dir():
            survey.directory(f"assets/{folder.name}", folder)
    survey.workshop(args.workshop)
    survey.write(args.output, version["version"])


if __name__ == "__main__":
    main()
