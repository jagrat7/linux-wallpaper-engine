# 1. One provider interface, and one provider per kind of source

Status: accepted, 2026-11-28. Issues: JAG-72, JAG-199, JAG-73. The online catalog moved out to its own service in ADR 0004. Amended 2026-11-30 by ADR 0008: the library read moved from the wallpaper service, which is gone, to `readLibrary` beside the providers. Amended 2026-11-30 by ADR 0011: `mutate` also takes `add-folder` and `remove-folder`, which only the local provider accepts, and the local provider moves a removed image to the trash.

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

  /** Can it be used right now. Answers at once, from what the last scan found. */
  status(): ProviderStatus

  /** The wallpapers on disk, which is the library. Remembered after the first scan; `fresh` rescans. */
  query(options?: { fresh?: boolean }): Promise<Wallpaper[]>

  /**
   * Take a wallpaper out of the library. `id` is the provider's own id, `Wallpaper.id`, not the key.
   * A local folder deletes the file; Steam asks the Steam remote to unsubscribe.
   */
  mutate(action: { kind: 'remove'; id: string }): Promise<MutationResult>
}
```

There is one provider per kind of source, not one per folder or repository. Local folders and git repositories are different things:

- The `local` provider reads every local folder the user adds, in place.
- The `git` provider reads the wallpapers downloaded from every git repository. The repositories themselves are never cloned: the git remote browses them online and downloads one file at a time (ADR 0004).

The lists of folders and repositories are saved in settings, so adding one is a settings change.

Providers are kept in a static list, `PROVIDERS` in `src/main/services/providers/provider.ts`. There is no registry service.

A provider has no `subscribe`. When its library changes on disk, it drops its remembered scan and announces `wallpaper.getWallpapers` on the invalidation service itself, as the supervisor announces `wallpaper.stopped`.

Each `Wallpaper` names its `provider` and its `kind`. Its `id` is the provider's own id; for Steam, the Workshop folder name. `wallpaperKey(provider, id)` in `src/shared/utils/wallpaper-key.ts` builds the key saved data moves to (ADR 0005), such as `steam:3785631484`, and `parseWallpaperKey` reads one back. A provider never sees the key: whoever holds one parses it and asks that provider with the id.

Rules found while building the Steam provider (JAG-199):

- A remembered scan also expires after `CACHE_TTL`, as the library cache did before. The Steam watcher sees folders come and go at the top level only, so a download that fills a folder after it appears is caught by the expiry or a refresh.
- `status()` answers from the last scan, so it says `ready` before the first one.
- Only a Workshop download has a `workshopId`. A preset that ships with Wallpaper Engine has none, and the Steam provider's `mutate` refuses to remove one without asking Steam. The Steam provider is `unavailable` when no Steam library has a Workshop or preset folder for Wallpaper Engine.
- The wallpaper service sorts the merged library by title; a provider returns its wallpapers in any order. A provider whose scan rejects is left out of the library rather than hiding the rest.
- The refresh button (`diagnose({ kind: 'invalidateCache' })`) starts a `fresh` read in every provider and does not wait for it. The catalog read that follows joins those scans, so the page shows it is fetching while they run, and a failed scan is left out there like any other.

## Why

- **One concept.** Callers learn one type for the library.
- **Only the disk.** Anything done on the web, like browsing and downloading, is a remote's job (ADR 0004). Removing from the library sits here, so local folders have it too.
- **Steam already works this way.** It is one provider that scans several library folders.
- **The library can tell what is browsable** from `hasRemote`, without asking the remotes.
- **Simple ids.** Provider ids are a short fixed list. The folder or repository a wallpaper came from is part of its own id, not the provider's.
- **Small reads.** `status()` is one read for all state.

## What we gave up

- **A hidden link to the app's events.** A provider announces changes on the invalidation service, which the types do not show.
- **The wallpaper service keeps no library cache of its own.** It merged what each provider remembers on every read; since ADR 0005's step 2 it answers from the database, which those reads reconcile.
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

- JAG-199: the Steam provider, with all four members.
- JAG-73: the Steam remote behind the Steam provider's `mutate` and `wallpaper.remove` routing library removal through the provider (done); Wallhaven, git and local providers follow.
- JAG-228: the local provider (ADR 0011).
