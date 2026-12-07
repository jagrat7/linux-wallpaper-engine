"""Extract built-in effects, their shader annotations, and texture slot defaults."""

import argparse
import json
from pathlib import Path
import re
import runpy

survey = runpy.run_path(str(Path(__file__).with_name("survey_scene_json.py")))
load_json, STEAM, ROOT = (survey[key] for key in ("load_json", "STEAM", "ROOT"))

COMBO = re.compile(r"^\s*//\s*\[(COMBO|COMBO_OFF|OFF_COMBO)\]\s*(\{.*\})\s*$")
UNIFORM = re.compile(r"\buniform\s+(\w+)\s+(\w+)(?:\s*\[[^\]]+\])?\s*;\s*//\s*(\{.*\})\s*$")
INCLUDE = re.compile(r'^\s*#\s*include\s+"([^"]+)"')
CONDITION = re.compile(r"^\s*#\s*(ifdef|ifndef|if|elif|else|endif)\b\s*([^/]*)")
SLOT = re.compile(r"g_Texture(\d+)$")


def find_file(roots, name):
    return next((path / name for path in roots if (path / name).is_file()), None)


def annotations(assets, roots, file, conditions=(), seen=()):
    if file in seen:
        return
    branches = []
    for number, line in enumerate(file.read_text(encoding="utf-8-sig").splitlines(), 1):
        directive = CONDITION.match(line)
        if directive:
            command, test = directive.groups()
            if command in {"if", "ifdef", "ifndef"}:
                branches.append([f"#{command} {test.strip()}"])
            elif command == "endif":
                branches.pop()
            else:
                branches[-1].append(f"#{command} {test.strip()}".rstrip())
        active = conditions + tuple(" → ".join(branch) for branch in branches)
        include = INCLUDE.match(line)
        if include:
            target = find_file((file.parent, *roots), include[1])
            if target:
                yield from annotations(assets, roots, target, active, (*seen, file))
        combo = COMBO.match(line)
        uniform = UNIFORM.search(line)
        if combo or uniform:
            meta, _ = load_json((combo[2] if combo else uniform[3]).encode())
            yield {
                "source": str(file.relative_to(assets)),
                "line": number,
                "preprocessor_branches": list(active),
                "metadata": meta,
                **({"directive": combo[1]} if combo else {
                    "uniform": uniform[2], "glsl_type": uniform[1],
                }),
            }


def display_label(locale, token):
    return locale.get(token, token) if isinstance(token, str) else None


def classify_type(annotation):
    meta = annotation["metadata"]
    if "type" in meta:
        return meta["type"]
    if "directive" in annotation:
        return "combo"
    glsl_type = annotation["glsl_type"]
    if glsl_type.startswith("sampler"):
        return "texture"
    if meta.get("int"):
        return "integer"
    if glsl_type == "float":
        return "number"
    return glsl_type


def texture_asset(assets, effect, name):
    if not isinstance(name, str) or not name or name.startswith(("_alias_", "_rt_")):
        return None
    path = f"materials/{name}.tex"
    texture = find_file((effect, assets, effect / "preview"), path)
    return str(texture.relative_to(assets)) if texture else None


def collect_textures(assets, effect, material_pass, uniforms, effect_pass):
    slots = {}
    for number, value in enumerate(material_pass.get("textures", [])):
        slots[number] = {"material_texture": value}
    for bind in effect_pass.get("bind", []):
        slots.setdefault(bind["index"], {})["render_target_bind"] = bind
    for annotation in uniforms:
        index = SLOT.fullmatch(annotation.get("uniform", ""))
        if index is not None and annotation["glsl_type"].startswith("sampler"):
            slot = slots.setdefault(int(index[1]), {})
            slot.setdefault("annotations", []).append(annotation)
    result = []
    for index, slot in sorted(slots.items()):
        found = slot.get("annotations", [])
        value = slot.get("material_texture")
        if isinstance(value, dict):
            value = value.get("name")
        defaults = list(dict.fromkeys(
            annotation["metadata"]["default"] for annotation in found
            if isinstance(annotation["metadata"].get("default"), str)
            and annotation["metadata"]["default"]
        ))
        if "render_target_bind" in slot or (
            isinstance(value, str) and value.startswith(("_alias_", "_rt_"))
        ):
            source = "render_target"
        elif defaults and all(name.startswith(("_alias_", "_rt_")) for name in defaults):
            source = "render_target"
        elif value:
            source = "material"
        elif defaults:
            source = "shader_default"
        elif index == 0 and (not found or all(a["metadata"].get("hidden") for a in found)):
            source = "pipeline_input"
        else:
            source = "user_or_pipeline_input"
        result.append({
            "index": index, "source_kind": source, "shader_defaults": defaults,
            "resolved_default_tex": {
                name: texture_asset(assets, effect, name)
                for name in ([value] if source == "material" else []) + defaults
            },
            "enabling_combos": sorted({
                annotation["metadata"]["combo"] for annotation in found
                if "combo" in annotation["metadata"]
            }),
            **slot,
        })
    return result


def collect_passes(assets, effect, effect_pass, locale):
    material_name = effect_pass.get("material")
    if material_name is None:
        return []
    material_path = find_file((effect, assets), material_name)
    if material_path is None:
        raise FileNotFoundError(f"{effect.name}: {material_name}")
    material, _ = load_json(material_path.read_bytes())
    passes = []
    roots = (effect / "shaders", assets / "shaders")
    for material_pass in material["passes"]:
        shader = material_pass["shader"]
        files = [find_file(roots, f"{shader}.{ext}") for ext in ("vert", "frag", "geom")]
        uniforms = []
        properties = []
        for file in filter(None, files):
            for annotation in annotations(assets, roots, file):
                meta = annotation["metadata"]
                label_key = meta.get("label")
                if "directive" in annotation:
                    label_key = meta.get("material")
                    identifier = meta.get("combo")
                else:
                    identifier = meta.get("material")

                annotation["label"] = display_label(locale, label_key)
                if annotation.get("glsl_type", "").startswith("sampler"):
                    uniforms.append(annotation)
                elif identifier and not meta.get("hidden"):
                    is_combo = "directive" in annotation
                    overrides = material_pass.get(
                        "combos" if is_combo else "constantshadervalues", {}
                    )
                    default = overrides.get(identifier, meta.get("default"))
                    options = meta.get("options")
                    if isinstance(options, dict):
                        annotation["options"] = [
                            {"label": display_label(locale, key), "value": value}
                            for key, value in options.items()
                        ]
                    properties.append({
                        "id": identifier, "type": classify_type(annotation), "default": default,
                        **annotation,
                    })
        passes.append({
            "shader": shader,
            "shaders_found": [str(file.relative_to(assets)) for file in files if file],
            "properties": properties,
            "textures": collect_textures(assets, effect, material_pass, uniforms, effect_pass),
        })
    return passes


def catalog(installation):
    assets = installation / "assets"
    version, _ = load_json((installation / "version.json").read_bytes())
    locale, _ = load_json((installation / "locale/ui_en-us.json").read_bytes())
    effects = []
    for path in sorted((assets / "effects").glob("*/effect.json")):
        effect = path.parent
        data, relaxed = load_json(path.read_bytes())
        effects.append({
            "id": effect.name,
            "file": str(path.relative_to(assets)),
            "name_key": data.get("name"),
            "name": display_label(locale, data.get("name")),
            "description_key": data.get("description"),
            "description": display_label(locale, data.get("description")),
            "replacementkey": data.get("replacementkey"),
            "group": data.get("group"),
            "version": data.get("version"),
            "performance": data.get("performance"),
            "preview": data.get("preview"),
            "strict_json": not relaxed,
            "dependencies": data.get("dependencies", []),
            "passes": [
                {"index": index, **effect_pass,
                 "material_passes": collect_passes(assets, effect, effect_pass, locale)}
                for index, effect_pass in enumerate(data["passes"])
            ],
        })
    return {"wallpaper_engine_version": version["version"], "locale": "en-us", "effects": effects}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--installation", type=Path, default=STEAM / "common/wallpaper_engine")
    parser.add_argument("--output", type=Path, default=ROOT / "docs/re/data/effects-catalog.json")
    args = parser.parse_args()
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(
        json.dumps(catalog(args.installation), ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )


if __name__ == "__main__":
    main()
