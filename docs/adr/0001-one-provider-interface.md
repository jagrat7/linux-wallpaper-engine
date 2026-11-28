# 1. One provider interface, and one provider per kind of source

Status: accepted, 2026-11-28. Issues: JAG-72, JAG-199, JAG-73. The online catalog moved out to its own service in ADR 0004.

## Context

wallpaperX is growing from Steam Workshop only to several providers: Steam Workshop, Wallhaven, git repositories and local folders. Three of the four have an online catalog. The Workshop page becomes a Browse page that serves all of them.

We needed one shape that every provider fits, small enough that the library needs no provider-specific code. Browsing and downloading are not part of it; they belong to remotes (ADR 0004).

## Decision

Every provider implements one interface. Shared types live in `src/shared/contracts/`, which replaced `src/shared/constants/` everywhere.

```ts
export type ProviderId = 'steam' | 'wallhaven' | 'git' | 'local'

export interface ProviderStatus {
  state: 'ready' | 'unavailable'
  /** Why it is unavailable, e.g. "The Steam library folder is missing". */
  message?: string
}

/** Where the wallpapers in the library come from. */
export interface IProvider {
  readonly descriptor: {
    id: ProviderId
    label: string
    /** Has an online catalog to browse and download from. Its remote has the same id (ADR 0004). */
    hasRemote: boolean
  }

  /** Can it be used right now. Answers at once. */
  status(): ProviderStatus

  /** The wallpapers on disk, which is the library. Remembered after the first scan; `fresh` rescans. */
  query(options?: { fresh?: boolean }): Promise<Wallpaper[]>

  /** Take a wallpaper out of the library. A local folder deletes the file; Steam asks the Steam remote to unsubscribe. */
  mutate(action: { kind: 'remove'; id: string }): Promise<MutationResult>
}
```

There is one provider per kind of source, not one per folder or repository. Local folders and git repositories are different things:

- The `local` provider reads every local folder the user adds, in place.
- The `git` provider reads the wallpapers downloaded from every git repository. The repositories themselves are never cloned: the git remote browses them online and downloads one file at a time (ADR 0004).

The lists of folders and repositories are saved in settings, so adding one is a settings change.

Providers are kept in a static list. There is no registry service.

A provider has no `subscribe`. When its library changes on disk, it drops its remembered scan and announces `wallpaper.getWallpapers` on the invalidation service itself, as the supervisor announces `wallpaper.stopped`.

## Why

- **One concept.** Callers learn one type for the library.
- **Only the disk.** Anything done on the web, like browsing and downloading, is a remote's job (ADR 0004). Removing from the library sits here, so local folders have it too.
- **Steam already works this way.** It is one provider that scans several library folders.
- **The library can tell what is browsable** from `hasRemote`, without asking the remotes.
- **Simple ids.** Provider ids are a short fixed list. The folder or repository a wallpaper came from is part of its own id, not the provider's.
- **Small reads.** `status()` is one read for all state.

## What we gave up

- **A hidden link to the app's events.** A provider announces changes on the invalidation service, which the types do not show.
- **The wallpaper service keeps no library cache of its own.** It merges what each provider remembers on every read.
- Each git repository is not its own entry on the Browse page. "Git" appears once, with the repositories as a filter or as home sections.
- One status covers every folder the local provider reads. A single missing folder shows up in the message, not as its own greyed-out entry.
- Users can add repositories and folders, but not a whole new kind of provider. That would need a plugin system.

## Rejected

- **One `request({ kind })` verb.** Could not say in the types what each provider supports.
- **The online catalog as `remote` on the provider.** Replaced by ADR 0004: it gave the provider two jobs and two `mutate`s.
- **A driver that creates providers from settings, as T3 Code does.** It only helps kinds that come in many copies, and one provider reading many folders or repositories covers that with no extra type.
- **`subscribe`.** Its one listener, the wallpaper service, only passed the news on. Added back only when something needs it.
- **A single-wallpaper lookup on the provider.** It existed only because the first scan is slow. The wallpaper service keeps its last library result, and the database answers this after the SQLite move.

## Build order

- JAG-199: `ProviderId`, `descriptor`, `query`, for the Steam provider only.
- JAG-73: `status`, `mutate`, and the Wallhaven, git and local providers.
