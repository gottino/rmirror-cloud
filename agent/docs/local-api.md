# Local API v2: contract between rMirror.app (Swift) and rmirror-core (Python)

Status: agreed contract for rMirror for Mac 2.0. The Swift app is built against this document and the core
implements it. Change the document first, then both sides.

The legacy routes (`/api/status`, `/api/notebooks/tree`, …) and the Flask-rendered page stay as they are for the
legacy menu-bar mode. The native app uses **only** `/api/v2/*` and `/health` itself; the browser it opens uses
`/auth/bridge` (only through the URL returned by `POST /api/v2/auth/begin`), `/auth/callback` and `/auth/done`. In headless mode the core registers nothing else: no `/`, no legacy `/api/*`, no `/updates`, no static
files (they take no app token and could re-point the core at another server). Those paths answer 404.

## Process contract

The app starts the core as a plain child process:

```
<bundle>/Contents/Resources/core/rmirror-core --headless
```

| Aspect | Rule |
|---|---|
| Mode | `--headless`: no menu bar (rumps is never imported), no browser launch, no console prompts. Web server and sync loop only. |
| Environment | Optional `RMIRROR_CONFIG_PATH`. Nothing secret goes into the environment or the arguments: on macOS any process of the same user can read another process's initial environment (`ps eww`). `RMIRROR_APP_TOKEN` is **not** read in headless mode; if it is set, the core ignores it and logs one warning (without the value). |
| Launch token | Right after starting the core the app writes the token as the **first line on stdin**: 32+ random bytes as hex (64 hex characters) followed by `\n`, then keeps the pipe open and writes nothing more. The core reads exactly that one line (unbuffered, nothing after the newline) before it binds anything, waiting at most 10 s. Missing, empty, shorter than 32 characters, not received in time, or EOF before a full line → exit 4. The token is never logged. |
| Listen address | `127.0.0.1` **and** `[::1]` on `config.web.port` (default 5555). The port must stay fixed because the dashboard sign-in callback targets `localhost`, which a browser may resolve to either address; holding both means no other process can receive the sign-in. If either is taken the core exits 3. (A Mac without IPv6 loopback only gets `127.0.0.1`.) |
| Ready signal | One line on stdout once the server accepts connections: `RMIRROR_CORE_READY port=<port> api=2`. This is the only readiness signal: the app never treats an answer on the port as proof that its own core is ready, because another process could be listening there. |
| Parent watch | After the token line the core watches stdin on a background thread. EOF means the app is gone: shut down cleanly and exit 0, normally within 1 second and at most 6 seconds. The app keeps the write end open for its whole life and writes nothing after the token line. If stdin is missing, closed or at EOF before the token line, the core exits 4 without starting. |
| stdout | After the ready line the core writes nothing more to stdout (logs go to the log file). The app must still keep draining stdout (and stderr) for the core's whole life so a write can never block it. |
| Stop | `SIGTERM` → clean shutdown (existing `Agent.shutdown()`), exit 0. |
| Exit codes | `0` clean stop · `3` port already in use on `127.0.0.1` or `[::1]` (another rMirror is running) · `4` no valid launch token on stdin (missing, empty, shorter than 32 characters, not within 10 s, or EOF first) · `1` anything else. |
| Logs | `~/Library/Logs/rMirror/agent.log` (+ rotations `.1`–`.3`, 5 MB each, user-only), beside the app's `core-failures.log`. Settings and upload records: `~/Library/Application Support/rMirror/`. Builds before 2.0 used `~/.config/rmirror/`; the core moves those files once at start-up (`app/storage.py`). Nothing sensitive on stdout/stderr. |

## Request rules

- Every `/api/v2/*` request must carry `X-RMirror-App-Token: <launch token>`. Compare in constant time.
  Missing or wrong → `401` with error code `bad_app_token`. This is checked for every path under `/api/v2/` before
  routing, so unknown paths and wrong methods also answer 401 without the token (with the token: 404 / 405 with
  code `invalid_request`). This is in addition to the existing Host/Origin checks (headless also accepts
  `Host: [::1]:<port>`).
- `/health`, `/auth/bridge`, `/auth/callback` and `/auth/done` take no app token (the browser calls them). Their
  existing protections (one-time state, callback validation) are unchanged; in headless mode `/auth/bridge` also
  needs a single-use ticket from `POST /api/v2/auth/begin`.
- JSON in, JSON out, UTF-8. Timestamps are ISO 8601 UTC strings or `null`.
- Errors: non-2xx with

```json
{"error": {"code": "not_signed_in", "detail": "technical text for the log, never shown to users"}}
```

Error codes: `bad_app_token` (401) · `not_signed_in` (401) · `invalid_request` (400) · `sync_already_running` (409)
· `not_found` (404) · `core_not_ready` (503) · `cloud_timeout` (504) · `cloud_error` (502) · `internal` (500).

The core never returns user-facing sentences in v2. It returns codes and numbers; the app owns all wording.

## Endpoints

### `GET /api/v2/state`

The one call the app polls (every 2 s while a window is open, every 15 s otherwise). Must be cheap: no cloud
round-trip on the request path. Quota comes from a cache the core refreshes itself (at sign-in, after each
upload batch, and at most every 5 minutes).

```json
{
  "api_version": 2,
  "core_version": "2.0.0",
  "auth": {"state": "signed_in", "signed_in": true, "email": "user@example.com", "sign_in_required": false},
  "environment": {"name": "production", "api_url": "https://rmirror.io/api/v1", "dashboard_url": "https://rmirror.io"},
  "folder": {"path": "/Users/x/Library/Containers/com.remarkable.desktop/…/desktop", "state": "ok"},
  "watcher": {"state": "running", "observer_alive": true, "last_event_at": null, "last_rescan_at": "2026-11-23T08:00:00Z"},
  "queue": {"pending": 0, "running": true, "paused_reason": null},
  "quota": {"used": 4, "limit": 200, "remaining": 196, "reset_at": "2026-12-01T00:00:00Z", "fetched_at": "2026-11-23T08:00:00Z"},
  "first_sync": {"completed": false},
  "catch_up": {"state": "done", "unselected_on_server": 0},
  "sync": { "…same object as GET /api/v2/sync/progress…": 0 },
  "last_upload_at": null
}
```

- `auth.state`: `checking` (a sign-in is stored and its first check has not finished) | `signed_in` | `signed_out`
  (no stored sign-in, or the cloud rejected it) | `offline` (a sign-in is stored but the cloud could not be reached;
  the core retries with backoff from 5 s up to 60 s and moves to `signed_in` by itself). `signed_in` (bool) and
  `sign_in_required` stay for compatibility.
- `auth.sign_in_required`: the stored sign-in was rejected by the cloud; the user must sign in again.
- `auth.email`: `null` until the core has fetched the account (shortly after sign-in) and whenever signed out.
- `environment.name`: `production` | `staging` | `custom`.
- `folder.state`: `ok` | `missing` (path does not exist: reMarkable desktop app not installed or never synced)
  | `unreadable` (path exists but listing it raises a permission error: macOS privacy protection).
  The core re-checks on every call; this is what makes the permission screen clear itself.
- `watcher.state`: `idle` | `starting` | `running`.
- `queue.paused_reason`: `null` | `sign_in` | `quota` | `rate_limited` | `offline`. `sign_in` and `quota` are the
  queue's pauses; `rate_limited` (waiting for Retry-After) and `offline` (waiting to retry a network or 5xx error)
  are shown while the worker waits and clear by themselves.
- `quota`: `null` when signed out or never fetched (or fetched for another environment). `limit` `-1` means
  unlimited, then `remaining` is `null`. `reset_at` may be `null`.
- `first_sync.completed`: never `true` while `catch_up.state` is `pending` (clients ignore it then). Otherwise `true`
  iff at least one page (`.rm` file) is recorded as uploaded in the upload manifest for the current API host and
  account, including pages the first-contact catch-up found already on the server (see "First contact with a
  server"): someone switching to a server that already has their pages is completed without a sync. Hosts set up
  by an earlier version (`catch_up.state` `not_needed`) also count as completed when the config holds a saved
  notebook selection (`sync.sync_all_notebooks` false and `sync.selected_notebooks` not empty), so existing users
  are not sent through the first sync again. That shortcut never applies to `done`, `unavailable` or `pending`.
- `last_upload_at`: when this core last uploaded a file for the current host; records made by the catch-up (the
  server already had the file) are not uploads and do not count. `null` if never.
- `catch_up.state`: `pending` | `done` | `unavailable` | `not_needed`.
  - `pending`: the current host has not been caught up with for this account yet (the core is asking the server
    what it has, or retrying after a network error, 429 or 5xx), or a different account than the one the upload
    records belong to has signed in and the core has not reset them yet. Clients treat `pending` like starting
    (the app shows its starting screen) and do not evaluate `first_sync`. It also reads `pending` while signed out
    if the host was never caught up with, and stays `pending` while the watcher cannot run (folder missing or
    unreadable): clients only evaluate `catch_up` while `auth.state` is `signed_in` and `folder.state` is `ok`.
    Retryable failures end after 10 minutes in a row: the core then continues without the server's list
    (`unavailable`), so `pending` does not last forever while the cloud is reachable enough to sign in.
  - `done`: the catch-up used the server's list (`GET /sync/stored-pages`).
  - `unavailable`: the core continued without the server's list: the backend does not have the endpoint (older
    backend), it answered another 4xx or something that is not a valid list, or retryable errors lasted 10
    minutes. Not permanent: the core asks again once each time its watcher starts (core start, sign-in, folder
    change) and moves to `done` when that works (see "First contact with a server", rule 9).
  - `not_needed`: the host was initialised by an earlier version (its upload records were adopted for the account).
  - While the account e-mail is not known yet (shortly after a sign-in), the stored records are assumed to belong
    to the signed-in account.
- `catch_up.unselected_on_server`: the number of notebooks in the folder (not deleted on the server) that the server
  had pages for at the catch-up and that are not selected now. Always 0 while everything is synced
  (`sync_all` true): `GET /api/v2/notebooks` then shows every notebook as selected, so nothing is unticked. Non-zero
  only while the selection notice is pending: the notice is raised by a catch-up (or a later upgrade from
  `unavailable`) that found at least one such notebook, and cleared for good (this host and account) by
  `POST /api/v2/catch-up/dismiss`, or when the count is 0 while `folder.state` is `ok` (a missing or unreadable
  folder reads 0 but does not clear it). After that it is always 0, so a user who later unticks a notebook is not
  nagged. 0 while signed out or `pending`.

### `GET /api/v2/notebooks`

The notebooks plus the folder tree; the app builds the tree from `folders` + each notebook's `parent_uuid`, and does
search and sorting.

```json
{
  "folder_state": "ok",
  "sync_all": false,
  "folders": [
    {"uuid": "f-work", "name": "Work", "parent_uuid": null},
    {"uuid": "f-2026", "name": "2026", "parent_uuid": "f-work"}
  ],
  "notebooks": [
    {"uuid": "…", "name": "Meeting Notes", "folder_path": ["Work", "2026"], "parent_uuid": "f-2026",
     "document_type": "notebook",
     "page_count": 12, "last_opened_at": "2026-11-20T10:00:00Z", "last_modified_at": "2026-11-20T10:05:00Z",
     "selected": true, "synced_pages": 12, "on_server": true}
  ]
}
```

- `notebooks` holds documents only (no trashed items, no PDFs/EPUBs, and no notebooks deleted on the server:
  those come back through `deleted-notebooks` → `resync`; their folders are still listed). `folder_path` is the
  chain of parent folder names, kept for older clients.
- `folders`: every folder that is not in the trash, including empty ones. A folder is in the trash if it or any
  ancestor has parent `"trash"` or `deleted: true`; it and the notebooks under it are left out. `parent_uuid` is
  `null` for a top-level folder. A folder whose parent does not exist in the library, or whose parent chain loops
  (A in B in A), is reported as top-level, never dropped. `name` is `"Untitled"` when the name is missing or empty.
  Sorted by name (case-insensitive), then uuid.
- Notebook `parent_uuid`: the uuid of the folder that directly contains it, `null` at the top level or when that
  folder does not exist; always either `null` or a uuid in `folders`.
- When `folder_state` is not `ok`, `folders` is `[]` like `notebooks`.
- `page_count`: the pages a sync of that notebook uploads: its page files (including pages not listed in the
  notebook's page order), capped by the saved page limit. The suggestion uses the same number.
- `synced_pages`: of the `page_count` pages (the newest within the page limit), how many are recorded as uploaded in
  the upload manifest for the current host, including pages the catch-up found on the server. Never more than
  `page_count`; 0 if unknown. `page_count - synced_pages` is not exactly what a sync uploads (a recorded page that
  was edited since is uploaded again; `pages_total` of the progress has the exact number).
- `on_server`: the server had pages of this notebook when the core caught up with it (`false` when unknown: before
  the catch-up, or while `catch_up.state` is `unavailable` or `not_needed`).

### `PUT /api/v2/selection`

Body `{"sync_all": false, "selected_notebooks": ["uuid", …]}`. Persists to the config. Same semantics as the
legacy selection route, including baselining of unselected notebooks. Returns `{"ok": true}`.

### `POST /api/v2/catch-up/dismiss`

Clears the selection notice for the current host and account (`catch_up.unselected_on_server` reads 0 from then
on). No body. `{"ok": true}`.

### `GET /api/v2/first-run/suggestion?max=3`

The most recently opened notebooks (fall back to last modified) that together fit the remaining quota.

```json
{
  "notebooks": [{"uuid": "…", "name": "Meeting Notes", "page_count": 12}],
  "total_pages": 23,
  "quota": {"limit": 200, "remaining": 196},
  "reason": "ok"
}
```

- Never suggest more pages than `remaining`. Skip a notebook that does not fit and try the next one. Notebooks
  without pages and notebooks deleted on the server are never suggested.
- `reason`: `ok` | `no_notebooks` | `quota_exhausted` | `none_fit` (pages are left, but every notebook is bigger)
  | `not_signed_in` | `folder_unavailable`. With any reason other than `ok`, `notebooks` is empty.
- `quota` is `null` when signed out.
- Unlimited quota: any `max` notebooks fit; `quota.remaining` is `null`.

### `POST /api/v2/sync/start`

Body `{"notebook_uuids": ["…"], "page_limit": null}`. Both optional.

- With `notebook_uuids`: save them as the selection (`sync_all` false), then start the initial sync. One request,
  no separate save step. An empty list, or a list none of whose notebooks is in the folder, is `400 invalid_request`.
  The job is taken before anything is saved, so a refused (409) request never changes the selection.
- Without: sync the current selection.
- `page_limit`: integer ≥ 1 sets and persists the page limit for this and later syncs. Omitted (or `null`): keep the limit already saved. To remove a limit use `PUT /api/v2/settings` with `"page_limit": null`.
- Reuses the existing initial-sync job. `202 {"ok": true}` on start; `409 sync_already_running`; `401 not_signed_in`.

### `GET /api/v2/sync/progress`

```json
{
  "state": "running",
  "outcome": null,
  "counts": {"uploaded": 4, "failed": 0, "left_out_by_page_limit": 0, "will_retry": 0,
             "notebooks_done": 1, "notebooks_total": 3, "pages_total": 23},
  "started_at": "2026-11-23T08:00:00Z",
  "finished_at": null
}
```

- `state`: `idle` | `running` | `done`.
- `outcome` (when `done`): `success` | `partial` (some pages failed) | `stopped_quota` | `stopped_sign_in` | `failed`.
- `will_retry`: pages deferred because the cloud asked to slow down. `pages_total` may be `null` if unknown.
- Every key of `counts` is always present (zeros while idle; `pages_total` `null` while idle or when the sync
  was not started through `/api/v2/sync/start`).
- `pages_total` is the number of pages this run will try to upload: for each notebook in the sync, its newest
  pages within the page limit, minus pages already uploaded in their current version for the current host (upload
  manifest). The sync uses the same rule, so it never re-uploads those pages either. When the sync has finished,
  `uploaded + failed + will_retry == pages_total` (except for `stopped_quota`).
- `left_out_by_page_limit` is reported next to that total, not inside it: the older pages beyond the page limit
  that are not uploaded yet. (A whole notebook failing to sync counts as 1 in `failed`.)
- `will_retry`: pages not uploaded because the cloud asked to slow down, and, after a `stopped_sign_in`, every page
  not reached. They are uploaded by the watcher's next rescan (after the next sign-in); they are never recorded as
  uploaded.
- The sync skips notebooks deleted on the server. Signing out during a sync ends it as `stopped_sign_in`.
- `outcome` mapping: `stopped_quota` / `stopped_sign_in` when the content sync ran out of quota or lost its
  sign-in; otherwise `success` when no page failed (rate-limited pages count as `will_retry`, not as failed),
  `failed` when pages failed and none was uploaded (or the job itself crashed), `partial` otherwise.

### `POST /api/v2/sync/resume`

Resume a paused queue (what legacy "Sync Now" does). `{"ok": true}`.

All "ok" style responses are exactly `{"ok": true}` (plus `needs_sign_in` for `PUT /api/v2/settings`).

### `GET /api/v2/settings` · `PUT /api/v2/settings`

```json
{
  "page_limit": null,
  "source_directory": "/Users/x/Library/Containers/…/desktop",
  "environment": {"name": "production", "api_url": "https://rmirror.io/api/v1"},
  "environment_presets": {"production": "https://rmirror.io/api/v1", "staging": "https://staging.rmirror.io/api/v1"}
}
```

`PUT` accepts any subset of `page_limit`, `source_directory`, `environment` (`{"name": "custom", "api_url": "…"}`).
It always returns `{"ok": true, "needs_sign_in": true|false}` (`true` when no sign-in is stored for the current host).

- `environment` while a sync is running → `409 sync_already_running`.
- A custom `api_url` must be `https`, or `http` to a loopback host (`localhost`, `127.0.0.1`, `::1`) → else
  `400 invalid_request`. Sign-ins are kept per server: the bare host name for https on the default port (as in
  1.x), `host:port` for any other port or for plain http to a remote host.
- `source_directory`: the core stops the watcher, records every file already in the new folder as a baseline
  (not uploaded) and watches the new folder. Nothing in it is uploaded until it changes or is synced through
  `/sync/start`. A folder change does not ask the server (no catch-up), as before. Exception: if the current host
  has not been caught up with yet, nothing is baselined and the coming catch-up covers the new folder.
Changing the environment keeps the existing behaviour (per-host sign-in, per-host manifest) and returns
`{"ok": true, "needs_sign_in": true|false}`.

### `POST /api/v2/auth/sign-out`

Removes the stored sign-in for the current host and stops the watcher. `{"ok": true}`.

### `POST /api/v2/auth/begin`

Starts a browser sign-in. `200 {"url": "http://127.0.0.1:<port>/auth/bridge?ticket=<ticket>"}`. The ticket is 32
random bytes (URL-safe), single use, valid 10 minutes; at most 5 are outstanding (a new one drops the oldest). It is
redacted from the access log like `token=` and `state=`.

### `GET /api/v2/deleted-notebooks` · `POST /api/v2/deleted-notebooks/<uuid>`

Same data as the legacy routes, reshaped:
`{"deleted_notebooks": [{"uuid": "…", "name": "…", "deleted_at": "<iso or null>"}]}` (empty list when signed out,
and also when the cloud answers with an error: the list is a hint, so a cloud error is not reported).
`POST` body `{"action": "resync" | "dismiss"}` returns `{"ok": true}`.
`resync` takes the notebook off the excluded list, selects it (unless everything is synced), forgets its upload
records for the current host and asks the watcher to rescan now, which uploads all its pages again (the page limit
does not apply, as for any watcher upload); `synced_pages` reads 0 until then. `dismiss` changes nothing locally.

### `GET /api/v2/notebooks/<uuid>/pages?offset=0&limit=50&order=asc`

One window of a notebook's pages as the cloud has them, with the recognised text (read from the cloud, so it
needs a sign-in; nothing is cached locally). `offset` is `>= 0` (default 0), `limit` is 1..100 (default 50),
`order` is `asc` or `desc` by page number; anything else is `400 invalid_request`.
`{"pages": [{"id": 12, "page_number": 1, "ocr_status": "completed", "ocr_text": "…"}], "total": 84, "has_more": true}`.
`ocr_text` is `null` until the page has been read; `ocr_status` is the cloud's value (`completed`, `pending`,
`pending_quota`, `failed`, …). `404 not_found` when the cloud has no such notebook; `401 not_signed_in` when signed
out; `502 cloud_error` / `504 cloud_timeout` as elsewhere. (The cloud's own list is called `items`; the core renames it.)

### `GET /api/v2/pages/<id>/pdf`

The PDF of one page (`id` is the page `id` from the list above): an `application/pdf` body. `404 not_found` when the
page does not exist, was removed, or is not the signed-in user's (the core does not say which). `401 not_signed_in`,
`502 cloud_error`, `504 cloud_timeout` as above. Page text and PDF bytes are never written to the log.

### `GET /api/v2/update-check`

Fallback when Sparkle is not configured. Same data as legacy `/api/updates/check`:
`{"has_update": false, "current_version": "2.0.0", "latest_version": "2.0.0", "download_url": null}`.

## First contact with a server (catch-up)

The upload manifest (SQLite next to the config) decides whether a file is uploaded. It is kept per API host and
bound to an account (the signed-in e-mail, lower-cased). The first time the core works with a host for an account
(no records, or the records belong to another account), it asks the server what it already has instead of only
recording every existing file as "already there" (the 1.x and early 2.0 rule, which silently dropped everything
that changed while rMirror was not syncing: server switch, reinstall, long gap):

1. Only while signed in. While signed out, checking or offline nothing is recorded for a host that has not been
   caught up with, and nothing is uploaded for it; file events are not queued until the catch-up has run (the
   catch-up reads the folder as it is then, so a change made meanwhile is not lost). When a sign-in completes
   (browser callback, or the stored sign-in confirmed after an environment switch) the core rescans at once
   instead of waiting for the periodic rescan.
2. When a sign-in completes for a host whose records belong to another account, that host's records are
   forgotten (other hosts are not touched) and the catch-up runs. If the core stops between the two, the next
   start finds the host without records and runs the catch-up. Records are bound by e-mail: an e-mail change at
   the identity provider looks like another account (one reset and catch-up). Records written by an earlier
   version (no account stored) are adopted without a catch-up for whoever signs in first on that host. Signing
   out clears nothing.
3. `GET {api_url}/sync/stored-pages` lists the account's notebooks with each page's `page_uuid`, `file_hash`
   (SHA-256 of the raw `.rm` file) and `ocr_status`.
4. A page file in the folder (`<folder>/<notebook uuid>/<page uuid>.rm`) that the server lists with the same hash
   and a status other than `failed` / `not_synced` is recorded as uploaded, in every notebook, selected or not
   (as a catch-up record: it does not change `last_upload_at`). Selecting such a notebook later only uploads what
   differs, and the page counts above include those pages.
5. Without an explicit selection (`sync.sync_all_notebooks` true, the default of a fresh install and of 1.x
   users who never saved a selection) everything else is recorded as before and nothing is uploaded: the
   first-sync screens decide what to upload.
6. With an explicit selection (`sync_all_notebooks` false), in selected notebooks that are not deleted on the
   server, these files get no record, so the watcher uploads them through its queue right away (with its usual
   handling of 429, 402, 401 and server errors):
   - the pages a sync would upload (the newest within the page limit);
   - pages beyond the page limit that the server holds in a different version (the server's copy follows the
     file); pages beyond the limit the server does not have are recorded as before;
   - the notebook's `.metadata` and `.content`, only if the server has the notebook or at least one of its pages
     is left to upload (renames and moves made meanwhile arrive; a PDF without annotations or an empty notebook
     the server does not know would otherwise be refused on every scan).
   Every other file type (`.pdf`, `.epub`, `.pagedata`, …) and every folder `.metadata` is recorded as before
   (folder uuids are never in a selection, so the watcher does not upload folder files at any time).
7. Everything else (notebooks not selected or deleted on the server) is recorded as before, so selecting a
   notebook later does not upload its whole history.
8. Errors: FastAPI's own 404 / 405 for the route (body `{"detail": "Not Found"}` / `{"detail": "Method Not
   Allowed"}`: older backend), any other 4xx except 401 and 429, and an answer that is not a valid list → the same
   rules with an empty server list right away (`unavailable`). Network errors, 429, 5xx and any other 404 (e.g.
   "User not found", a proxy page) → nothing is recorded, `catch_up.state` stays `pending`, retried after 5 s
   doubling up to 5 minutes; after 10 minutes of continuous failure → `unavailable` as above. 401 → the usual
   sign-in-required path (`auth.sign_in_required`, queue paused with `sign_in`), no retries until the next sign-in.
9. A host that is `unavailable` is asked again once per watcher start (not per rescan). On success every page that
   is recorded as before or has no record and that the server holds in its current version is recorded as
   uploaded (catch-up record), the notebook list for `on_server` is stored, the state becomes `done` and the
   selection notice is evaluated (raised only if it was never raised before). This never removes a record and
   never uploads anything by itself.
10. A host that has been caught up with for the signed-in account is not asked again (except rule 9): no extra
    request per rescan.

## Sign-in in headless mode

1. The app calls `POST /api/v2/auth/begin` and opens exactly the URL it returns
   (`http://127.0.0.1:<port>/auth/bridge?ticket=…`) in the default browser. The app never builds a bridge URL
   itself and never opens `/auth/bridge` without a ticket. In headless mode
   `/auth/bridge` only starts a sign-in for a valid ticket from that call; it uses the ticket up before it issues a
   state or contacts the cloud. Without a ticket (or with a wrong, used or expired one) it answers `403` with a
   plain "open rMirror and select Sign in again" page and issues no state. The legacy menu-bar mode is unchanged
   (no ticket).
2. The dashboard returns to `http://localhost:<port>/auth/callback?state=…&token=…` (this callback URL is built
   by the core and is unchanged). Validation and keychain storage unchanged.
3. On success in headless mode the callback stores the sign-in and answers `303` to `/auth/done` (so the browser
   leaves the URL that carries the token). `/auth/done` takes no input and renders a small page ("You're signed
   in. You can close this tab.") that also tries to open `rmirror://signed-in` so the app comes to the front. It
   never redirects to `/`. On failure the callback renders a result page in place with plain wording, no technical
   terms and nothing from the request.

### What a local process without the app token can still do

Call `GET /health`, and call `/auth/callback` with a state it cannot know (states are only issued by
`/auth/bridge` for a ticket, and tickets only by `POST /api/v2/auth/begin` with the app token), which is refused.
It cannot start a sign-in, read or change settings, or start a sync.
4. The app notices `auth.signed_in` on its next state poll and moves on. The `rmirror://` link is a convenience,
   never a carrier of secrets.

## Removed in 2.0 (issue #47)

- Password sign-in: the `/auth/login` fallback in `cloud_sync.py` and the related UI. Old config keys
  (`email`, `password`, `use_clerk_auth`) are ignored on load without failing and are no longer saved.
