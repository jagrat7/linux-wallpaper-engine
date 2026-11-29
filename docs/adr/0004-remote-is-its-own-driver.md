# 4. A remote is its own driver, as the workshop service is today

Status: accepted, 2026-11-28. Issues: JAG-72, JAG-73. Replaces the `remote` member of ADR 0001. Amended by ADR 0007: calls go over Effect RPC, not tRPC.

## Context

ADR 0001 put the online catalog inside the provider, as `provider.remote`. That gave a provider two jobs with different callers, different failures and two `mutate`s:

| | Provider | Remote |
| -- | -- | -- |
| Called by | Wallpaper service, library page | Browse page |
| Touches | Disk and file watchers | Network, the Steam client, paging |
| Fails when | A folder is missing | Offline, Steam not running, rate limited |
| Changes | Removes a file from the library | Downloads, unsubscribes |

The code already keeps these apart. The [workshop service](../../src/main/services/workshop/workshop.interface.ts) browses Steam Workshop and subscribes, while scanning the disk lives in the wallpaper service. Folding the workshop into the provider went against a pattern that works.

## Decision

Every online catalog is a driver of its own, shaped like the workshop service. They all implement one interface, as renderers do. The workshop service becomes the Steam remote.

```ts
// src/shared/contracts/remote.ts

/** A remote has the id of the provider whose library its downloads land in. */
export type RemoteId = Exclude<ProviderId, 'local'>

export interface RemoteStatus {
  state: 'ready' | 'unavailable'
  /** Why it is unavailable, e.g. "Steam is not running". */
  message?: string
  /** Downloads in progress. */
  downloads: { id: string; current: number; total: number }[]
}

export interface BrowseQuery {
  search?: string
  sort?: string
  filters?: Record<string, string>
  /** Whatever the last page handed back. */
  cursor?: string
}

export interface RemotePage {
  items: RemoteItem[]
  nextCursor?: string
  total?: number
}

export interface RemoteControls {
  sorts: Option[]
  filters: FilterField[]
  /** Home view: each section is a title plus a ready-made query. */
  sections: { title: string; query: BrowseQuery }[]
}
```

```ts
// src/main/services/remotes/remote.interface.ts

/** One online catalog: search it, download from it, and take back what was downloaded. */
export interface IRemote {
  readonly id: RemoteId
  readonly controls: RemoteControls

  /** Can it be reached right now, and what is downloading. Answers at once. */
  status(): RemoteStatus

  /** One page of results. Rejects when `status()` is unavailable; the status says why. */
  browse(query: BrowseQuery): Promise<RemotePage>

  /** Download an item, or take back a download. Steam subscribes and unsubscribes. */
  mutate(action: { kind: 'download' | 'remove'; id: string }): Promise<MutationResult>
}
```

```ts
// src/main/services/remotes/remote.utils.ts

/** Every remote. A static list, like providers and renderers; there is no registry service. */
export const REMOTES: readonly IRemote[]

export const remoteFor = (id: RemoteId): IRemote | undefined =>
  REMOTES.find((remote) => remote.id === id)
```

The provider keeps only the library, and says in `descriptor.hasRemote` whether it has a remote (ADR 0001). Its `mutate({ kind: 'remove' })` takes a wallpaper out of the library: a local folder deletes the file, and the Steam provider asks the Steam remote to unsubscribe, as the library page does today.

Rules:

- One Effect RPC group serves every remote and takes `remote: RemoteId` on each call (ADR 0007).
- A remote has no `subscribe`. When its status changes, it announces it on the invalidation service, and the Browse page reads `status()` again.
- `hasRemote` is true exactly when `remoteFor(provider.descriptor.id)` finds one. A test checks it.
- A remote's downloads land on disk, and its provider's file watcher picks them up. The remote never touches the library.
- Today's per-item `workshop.status` is split. Download progress comes from `status().downloads`. Path, size and update time come from the library, because the wallpaper is on disk.

## Why

- **The workshop service already works this way.** The Steam client, the auto-connect polling, the home sections and paging are all behind it today. This only gives it a shared shape.
- **Each side has one job.** The provider reads disk. The remote talks to the web. Neither needs two `mutate`s.
- **The link is the id.** A remote and the provider its downloads land in share one id, so there is no second list to keep in step.
- **Deep.** Four members hide the connection, retrying, paging, sections and download tracking. Delete the interface and the Browse page needs code for each source again.
- **AGENTS.md shape.** One `mutate` with kinds, one `status` snapshot.

## What we gave up

- **Steam lives in two places.** The Steam provider scans the workshop folders and the Steam remote talks to Steam. Removing a Steam wallpaper crosses from one to the other.
- **A hidden link to the app's events.** A remote announces status changes on the invalidation service, which the types do not show.

## Rejected

- **`remote` inside the provider (ADR 0001).** Two jobs in one interface, and two `mutate`s.
- **A remote service in front of all remotes**, as the supervisor is in front of renderers. The supervisor has its own work: the queue and what each screen shows. Nothing spans remotes, so a service in front would only pass calls through. The RPC handlers do that with `remoteFor`.
- **`IRemoteService` as the name.** Renderers and providers are drivers named `IRenderer` and `IProvider`; a remote is the same kind of thing.
- **Separate `download` and `remove` members.** One member per case, against AGENTS.md.
- **`subscribe`.** Left out until a real problem needs it. See Still open.
- **A per-item status call.** Progress is part of `status()`, as ADR 0001 decided.

## Still open

- **When the Steam remote checks for Steam.** Today the check runs only while the Browse page holds a subscription, and its listener count turns it on and off. Without `subscribe` that switch is gone. Decide when building the Steam remote.
- **Download progress.** Steam sends none, so the Steam remote must poll while it has downloads.

- `sort` and `filters` are plain text until the shared filter model in JAG-196 is designed.
- Only the Steam remote exists until JAG-73, so the shared interface is a guess until Wallhaven implements it.

## Build order

- JAG-199: the `IRemote` interface and shared types only. The workshop service stays as it is.
- JAG-73: the workshop service as the Steam remote, Wallhaven and git beside it, the remote list, and the Browse page on one RPC group.
