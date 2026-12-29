# 18. One engine draws every screen

Status: accepted, 2026-12-28. Amends ADR 0002 (what a session is for Wallpaper Engine) and ADR 0003 (when a replaced session stops, and what a failed start leaves). Needs Lovely 1.5.0. Its program is called `lovely` since ADR 0019. Amended by ADR 0020.

## Context

Each Wallpaper Engine wallpaper had a `linux-wallpaperengine` process of its own, and a change meant killing it and starting another. Measured on 1.4.0, the desktop showed for 0.2 to 0.55 seconds at each switch, then a video or web page was black for up to 0.26 seconds more. Changing the volume of one wallpaper restarted every screen. A wallpaper that could not load left a bare desktop, because the old one was already gone.

Lovely 1.5.0 can run as a daemon that takes commands over a Unix socket, with its own wallpaper and settings for each screen.

## Decision

- On a Wayland session with a layer shell, one `linux-wallpaperengine --daemon` draws every screen. `EngineDaemon` starts it with the first screen, keeps one connection to it, and stops it after the last. Each screen is its own session.
- Volume, mouse, audio, parallax, frame rate, automute and fullscreen change with their own commands while the wallpaper plays on. Scaling, particles and a wallpaper's own properties load it again on its screens. Only another assets folder needs a new daemon.
- The supervisor starts the new item first and stops what a screen showed afterwards. An old session whose screen was taken over by the same daemon has nothing left to stop. This also covers a change between Lovely and swaybg or awww.
- A screen whose start fails keeps what it plays.
- A change of a wallpaper's overrides starts only the screens that show it.
- When the daemon dies, the app starts it once more and shows everything again. If it dies again within a minute, its screens are forgotten, as for any backend. A wallpaper that crashes it while loading does not count, as it is not shown again.
- The daemon's state folder is the app's own, and what it saved about its screens is emptied before each start. The app's `screen_state` is the one record of what each screen shows.
- On X11, in window mode and where the daemon cannot start, each start gets a process of its own, as before.

## What we gave up

- **A crash takes every screen for a moment.** Before, it took the screens of one wallpaper, for good.
- **Two ways to run the same engine.** X11 and window mode keep the old one.
- **Errors after a wallpaper has loaded are not held against it.** The daemon's output is shared, so the compatibility check only listens while a wallpaper loads.

## Rejected

- **A process per wallpaper, started before the old one is killed.** Hides the desktop, but shows black before a video's first picture, has no transitions, and pays for the engine twice.
- **Letting the daemon bring its screens back after a crash.** The app would show them again anyway, for the pause and the overrides as they are now.
