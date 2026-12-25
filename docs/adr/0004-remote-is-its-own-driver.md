# 4. A remote is its own driver, as the workshop service is today

Status: accepted, 2026-11-28. Issues: JAG-72, JAG-73. Replaces the `remote` member of ADR 0001. Amended by ADR 0007: calls go over Effect RPC, not tRPC. Updated 2026-11-30 when the workshop service was replaced by the Steam remote (`src/main/services/remotes/steam/steam.ts`) and `RemoteRpcs`.

## Context

ADR 0001 put the online catalog inside the provider, as `provider.remote`. That gave a provider two jobs with different callers, different failures and two `mutate`s:

| | Provider | Remote |
| -- | -- | -- |
| Called by | Library page, RPC handlers | Browse page |
| Touches | Disk and file watchers | Network, the Steam client, paging |
| Fails when | A folder is missing | Offline, Steam not running, rate limited |
| Changes | Removes a file from the library | Downloads, unsubscribes |

The code already kept these apart. The old workshop service browsed Steam Workshop and subscribed, while scanning the disk lived with the library. Folding the workshop into the provider went against a pattern that worked.

## Decision

Every online catalog is a driver of its own, shaped like the old workshop service. They all implement one interface, as renderers do. The Steam remote replaces the workshop service.

```ts
// packages/contracts/src/remote.ts

/** Every online catalog id. A remote has the id of the provider whose library its downloads land in. */
export const REMOTE_IDS = ['steam', 'wallhaven', 'dharmx', 'bjarneo'] as const
export type RemoteId = (typeof REMOTE_IDS)[number]

export interface RemoteDownload {
  id: string
  current: number
  total: number
}

export interface RemoteStatus {
  state: 'ready' | 'unavailable'
  /** Why it is unavailable, e.g. "Steam is not running". */
  message?: string
  /** Downloads in progress. */
  downloads: RemoteDownload[]
}

export interface BrowseQuery {
  search?: string
  sort?: string
  filters?: Record<string, string[]>
  /** Whatever the last page handed back. */
  cursor?: string
  /** Maximum number of items to return for this page (e.g. home section previews). */
  limit?: number
}

export interface RemotePage {
  items: RemoteItem[]
  nextCursor?: string
  total?: number
  /** Number of items per page when the remote supports numbered paging. */
  pageSize?: number
}

export interface RemoteSection {
  id: string
  title: string
  query: BrowseQuery
}

export interface RemoteControls {
  sorts: Option[]
  filters: FilterField[]
  /** Home view: each section is a title plus a ready-made query. */
  sections: RemoteSection[]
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
  mutate(action: RemoteAction): Promise<MutationResult>
}
```

```ts
// src/main/services/remotes/remote.ts

/** The remotes this version has. A static list, like providers and renderers; there is no registry. */
export const remoteService = {
  remotes: [steamRemote, wallhavenRemote, dharmxRemote, bjarneoRemote],
  remoteFor(id: RemoteId): IRemote | undefined,
  disposeRemotes(): void,
} satisfies IRemoteService
```

The provider keeps only the library, and says in `descriptor.hasRemote` whether it has a remote (ADR 0001). Its `mutate({ kind: 'remove' })` takes a wallpaper out of the library: a local folder deletes the file, and the Steam provider asks the Steam remote to unsubscribe.

Rules:

- One Effect RPC group (`RemoteRpcs`: `remote.list`, `remote.controls`, `remote.status`, `remote.browse`, `remote.mutate`) serves every remote and takes `remote: RemoteId` on each call (ADR 0007).
- A remote has no `subscribe`. When its status changes, it announces `'remote.status'` on the invalidation service, and the Browse page reads `status()` again.
- `hasRemote` is true exactly when `remoteService.remoteFor(provider.descriptor.id)` finds one. A test checks it (`remote.test.ts`).
- A remote's downloads land on disk, and its provider's file watcher picks them up. The remote never touches the library.
- Per-item status is split. Download progress comes from `status().downloads`. Path, size and update time come from the library, because the wallpaper is on disk.
- Rules decided while building the Steam remote:
  - **Connection polling and liveness:** `SteamRemote` starts idle (`status()` reports `ready` before the first check, matching `SteamProvider.status()`). The first read or mutation tries connecting once directly (so Flatpak and Snap Steam work). If Steam cannot be reached, it marks `unavailable`, announces `'remote.status'`, and polls for a running Steam process every 3 seconds until it connects, then stops reconnect polling and starts a liveness check so a later Steam exit announces `'remote.status'`. Because `steamworks.js@0.4.0` panics if a second `init()` throws after a successful connection, `steamworks.init` is called at most once per process.
  - **Download progress:** `mutate({ kind: 'download' })` subscribes, triggers a high-priority download, and polls Steam's `downloadInfo` and `state` bitmask every second while active downloads exist, announcing `'remote.status'` whenever progress changes and stopping the timer once installed, removed, or idle.
  - **Multi-value filters and section previews:** `BrowseQuery.filters` carries string arrays (`Record<string, string[]>`), and `BrowseQuery.limit` lets home sections reuse `browse()` as bounded previews (omitting `nextCursor`) without a separate `discover()` method.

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
- **A remote service in front of all remotes**, as the supervisor is in front of renderers. The supervisor has its own work: the queue and what each screen shows. Nothing spans remotes, so a service in front would only pass calls through. The RPC handlers do that with `remoteFor`. `remoteService` is not one: it only holds the static list, and callers talk to the `IRemote` it finds.
- **`IRemoteService` as the name.** Renderers and providers are drivers named `IRenderer` and `IProvider`; a remote is the same kind of thing.
- **Separate `download` and `remove` members.** One member per case, against AGENTS.md.
- **`subscribe`.** Left out until a real problem needs it. See Still open.
- **A per-item status call.** Progress is part of `status()`, as ADR 0001 decided.

## Still open

- `sort` and `filters` are plain text until the shared filter model in JAG-196 is designed.
- The Wallhaven remote (JAG-230) is the second remote, and it fits the interface with no new members. Rules it added:
  - **Cursor:** the Browse page numbers pages with the Workshop cursor (`encodeWorkshopCursor`), so Wallhaven reads its page number from it. A random sort's `seed` is kept by the remote, not in the cursor.
  - **Unreachable:** a network failure, a call that takes over 20 s, a 5xx or an answer that is not the JSON the API documents makes `status()` unavailable for 30 s, doubling with each failure in a row up to 5 min; a 429 that outlasts three backoffs, for a minute. When that ends, the remote announces `'remote.status'` and reads ready, so the Browse page tries again. Only a readable answer ends a run of failures. A search page shows at most 24 wallpapers, whatever Wallhaven sends.
  - **Downloads:** the remote saves the image into `downloads/wallhaven` in the app's data folder, with Wallhaven's details (tags, uploader) beside it in `.meta/<id>.json`, since a search answers no tags. The image is written to a hidden part file and moved into place last, so the provider only ever sees whole files. `remove` deletes both, or stops a download in progress.
  - **Controls:** the Browse page draws its sort and filter dropdowns from `controls`. Filter keys and sort values are each remote's own; a remote ignores a value it does not list.
- The index catalog remotes, dharmx and bjarneo (JAG-231), are the third and fourth, again with no new members (ADR 0012). Both extend one `IndexCatalogRemote`. Rules they added:
  - **Controls that change:** `controls` is a getter built from the index read so far. Reading it starts loading the index, and the remote announces `'remote.controls'` when it arrives, so the page draws the categories.
  - **Cursor:** an offset into the filtered index (`{ o }`); it also reads the Browse page's page number (`{ p }`), counted in the `pageSize` it answers.
  - **Downloads:** as Wallhaven's, under `downloads/<id>/<path>`, with the index's details in `.meta/<path>.json`.

## Build order

- JAG-199: the `IRemote` interface and shared types only.
- JAG-73 (this step): the Steam remote replacing the workshop service, `REMOTES` / `remoteFor`, `RemoteRpcs`, and the UI migrated to `remote.*` and `wallpaper.remove`.
- JAG-230: the Wallhaven remote and provider, and the Browse page drawing its dropdowns from `controls`.
- JAG-231: the dharmx and bjarneo index catalogs, each a remote and a provider (ADR 0012).
- Follow-up: the Browse page remote picker (JAG-229).
