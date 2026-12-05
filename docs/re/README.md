# Wallpaper Engine editor: reverse engineering notes

This branch only. Findings about how Wallpaper Engine's editor (2.8.52, run under Proton) builds wallpapers, collected with [REA](https://github.com/morluto/rea) and Ghidra.

- `dev/re/rea.sh`: runs the REA CLI with Ghidra (`/opt/ghidra`) and JDK 21. REA needs Node 22.23.4+, 24.22.1+ or 26.12.1+, so the script uses mise's Node 26.14.
- `.mcp.json`: registers REA as a project-level MCP server for agents working on this branch.
- Large raw outputs (decompilations, dumps) go in `dev/re/out/`, which is gitignored.
