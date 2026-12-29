# 19. The engine's program is called lovely

Status: accepted, 2026-12-29. Amends ADRs 0017 and 0018, which name it `linux-wallpaperengine`. The app ships the program itself since ADR 0020.

## Context

Our fork of `linux-wallpaperengine` is a program of its own, but kept upstream's name, so the two were easy to mix up on PATH, in process lists and in package managers. From 1.5.1 its program, release archive and library are named `lovely`.

## Decision

- `WALLPAPER_ENGINE_BACKEND.command` is `lovely`, its label is Lovely, and `requires.since` is 1.5.1, the first release with the name. The renderer's id is `lovely` too. No setting or table saves that id, so nothing is migrated.
- A `linux-wallpaperengine` on PATH, or one the app downloaded, is no longer looked for. The app says Lovely is not installed and offers **Install**.
- `formerCommand` keeps the old name for two things. Processes an earlier release left are still found and stopped, or the old wallpaper would stay under the new one. Installing Lovely removes the old download, `<userData>/backends/linux-wallpaperengine`.
- Processes are matched by the program's own name, at the start or after a `/`. `lovely` is a common word, so a folder with that name must not match.

## What we gave up

- **Wallpapers coming back by themselves on the first start after the update.** They stay saved, and return once Lovely is installed.
