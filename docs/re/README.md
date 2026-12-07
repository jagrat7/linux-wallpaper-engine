# Wallpaper Engine editor: reverse engineering notes

This branch only. Findings about how Wallpaper Engine's editor (2.8.52, run under Proton) builds wallpapers, collected with [REA](https://github.com/morluto/rea) and Ghidra.

- `dev/re/setup.sh`: installs pinned REA 7.0.0, Ghidra 12.2 and Temurin JDK 25 under the ignored `dev/re/out/`. Downloads are checked against SHA-256 digests. This Linux x64 setup uses the existing mise Node 26.14; override its directory with `WE_RE_NODE_DIR`.
- `dev/re/rea.sh`: runs that project-local REA with its own config, cache, Java home directory and Ghidra analysis checkpoints. No global MCP registration or provider settings are written. Ghidra and Java can be overridden with `GHIDRA_INSTALL_DIR` and `JAVA_HOME`.
- `.mcp.json` (Claude) and `.codex/config.toml` (Codex): register REA as a project-level MCP server for agents working on this branch. Both start `dev/re/rea.sh mcp` from the repo root found with `git rev-parse`, so they work from any subfolder. Codex gets a 15-minute tool timeout because Ghidra decompiles of large functions can be slow. Prefer REA's MCP tools for Ghidra work: a session keeps the binary open and analyzed between calls, while each CLI call starts fresh.
- Large raw outputs (decompilations, dumps) go in `dev/re/out/`, which is gitignored.

REA 7 rejects the machine's Ghidra 12.1.2, and Ghidra 12.2 requires Java 25 or newer. The setup script keeps the compatible tools in this checkout rather than changing the system installs. `dev/re/tools/ghidra/query.sh` uses the same local Ghidra/JDK by default and reads the pre-existing 12.1.2 projects under `/var/tmp/we-re-ghidra` in read-only mode. It puts the selected JDK first on `PATH` and creates the project-local Java user-home directory before launch; Ghidra's launcher otherwise selects `java` from `PATH` first or refuses a missing home directory.

```sh
dev/re/setup.sh
dev/re/rea.sh function dev/re/out/bin/resourcecompiler64.exe 0x140020260 \
  --provider ghidra --detail summary --json \
  --evidence_output dev/re/out/model-compiler-evidence.json
python3 -I -B dev/re/tools/puppet_probe.py
python3 -I -B dev/re/tools/mdl.py sample-v23 dev/re/out/direct-puppet.mdl --warp
python3 -I -B dev/re/tools/mdl.py verify dev/re/out/direct-puppet.mdl
```

The direct `.mdl` writer uses only Python's standard library; it does not need REA, Wine or the resource compiler at runtime. The compiler probe is the independent oracle used to check its output. Its supported layout and corpus coverage are recorded in [formats/mdl.md](formats/mdl.md#modern-direct-writer).

`function` also reports missing facets. The large puppet loader (`0x14000e2c0`, 67,286 bytes) exceeds Ghidra's default 50 MiB decompiler response limit. Its assembly and referenced strings are available even when pseudocode is absent. A higher response limit can be requested with `REA_GHIDRA_DECOMPILE_MAX_PAYLOAD_MIB`; an absent pseudocode result must not be treated as a complete decompile.

[prototype.md](prototype.md) records backend verification. [formats/puppet-source.md](formats/puppet-source.md) records the editable puppet source and measured animation behavior. [renderer-fork.md](renderer-fork.md) records the selected Linux renderer development base, our renderer commits, pose-preserving blend checks and measured remaining gaps.
Effect parity: [effects-parity.md](effects-parity.md) checks all 45 built-in effects in our renderer against Wallpaper Engine and lists the engine gaps behind each difference.
Editor parity: [editor-parity.md](editor-parity.md) records the large remaining editor gaps and why scene gravity and wind are left out.
