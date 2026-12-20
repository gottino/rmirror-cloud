# Dashboard Redesign, Phase 6: Connections Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `/integrations` becomes the Connections screen: a headline that says where pages and todos go, rows for Notion, Obsidian, Todoist and Notion todos with their status and text actions, pickers and questions that open inside the row, and a sidebar foot that shows the same state.

**Architecture:** No backend change. One hook (`lib/useConnections.ts`) fetches the integrations list, the Obsidian status and the Todoist status, caches them for the page session, and feeds both the screen and the sidebar. All wording and state rules live in pure functions (`lib/connections.ts`) with a test per variant. The screen is a set of small components under `components/connections/`; the two setup pages become redirects to in-row pickers, and the OAuth callback pages send the user back with the right picker open.

**Tech Stack:** Next.js 15, React 18, Tailwind 3.4, vitest + Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-20-dashboard-redesign-design.md` (row "Connections"). Visual reference: `docs/design-directions/merged.html` (`connectionsView`, `PANELS`, `picker`, `ask`, `doConn`, the sidebar foot `#goes` and the `cx-item` count in `render`, CSS block "Connections"; preview states "Three connected", "Notion broken", "Nothing connected"). Roadmap: `2026-12-20-dashboard-redesign-roadmap.md`. Consumes Phase 1 (`AppShell`, `SidebarNav`) by the names its plan defines.

## Decisions taken in this plan

- **What "on", "half set up" and "broken" mean, from today's API:** a row is *off* when its target has no entry in `GET /integrations/`; *broken* when the entry has `needs_reconnect`; *half set up* when the entry exists, is not broken and `is_enabled` is false (OAuth done, no database or project chosen; Obsidian disabled counts as off); otherwise *on*. Notion todos is also broken when Notion pages is broken (they share the token).
- **The Notion database name is not shown in the row sentence.** The list endpoint does not return it. The sentence reads "Each notebook is a page in your Notion database." and the name appears when the user checks the connection, from the test endpoint's `details.database_title`: "Notion answered. rMirror can write to <name>." A failed check reads "Notion did not answer: <message>" in `status-wait`.
- **The Todoist project name** comes from `GET /integrations/todoist/status` (`project_name`) and is shown in bold.
- **Relative times** ("2 minutes ago", "on Friday", "on 12 November") come from one helper, `when()`, not from `timeAgo` ("2m ago").
- **"Make a new one" names** follow the mockup: "rMirror" (Notion pages), "rMirror todos" (Notion todos), "reMarkable Notes" (Todoist). A Notion database is created without a parent page (the backend then makes a parent page itself).
- **Cache:** `useConnections` keeps one module-level copy for 60 seconds, shared by every mount in the tab; any action on the Connections screen and every OAuth return reloads it.
- **`?pick=`** opens a picker only for a connection that is on or half set up and not broken; otherwise it is ignored. The parameter is removed from the URL once read.
- **Links elsewhere** that pointed at the setup pages (`OnboardingChecklist`, `SetupWizard`) now point at `/integrations`, where the row offers "Connect Notion".
- **The callback pages are restyled here** (ink spinner, plain sentences, no coloured circles), because they belong to this flow and still use brand-named colour classes that Phase 7 removes.

## Global Constraints

- Commit directly on branch `redesign` in `/Users/gottino/Code/rmirror-redesign`. Stage files by path; never stage untracked files you did not create. No push, no PR. Commit with the personal (gmail) git identity; check `git config user.email` before the first commit. Commit messages end with `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.
- No backend change in this phase. If one turns out to be needed, stop and report; do not add it. (For reference, backend commits elsewhere need `poetry run ruff check .` and `SECRET_KEY=test-only-key poetry run pytest -x -q --ignore=test_notion_properties.py`, through `poetry run` only.)
- Dashboard commands run in `dashboard/`. Before every dashboard commit: `npm test` (7 known failures under local Node 25 in the apiClient / useApiToken tests are pre-existing; nothing else may fail), `npm run lint` (includes the design lint), and the build as `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY="pk_test_$(printf 'example.clerk.accounts.dev$' | base64)" NEXT_PUBLIC_API_URL=https://rmirror.io npm run build`.
- Colour only through token classes; no new `EXEMPT` entries in `design/check-styles.mjs`. Green (`status-sent` on `status-sent-bg`) only for "Connected", "Up to date" and a successful check; terracotta (`status-wait`) only for "Not sending", "Reconnect" and a failed check. Buttons are ink; actions are text buttons except the one main action of an off or broken row (`btn`).
- Copy: "transcribed", never "OCR" or "read". Sentence case. No all-caps labels. No arrows on buttons. No `window.confirm`.
- No secrets in code, logs, commits or chat. The Obsidian key is shown once and kept only in component state; it is never logged or stored.
- Keep the existing `trackEvent` calls: `integration_setup_started` (connect Notion, Todoist, Obsidian), `integration_disconnected` (each disconnect), `notion_database_configured` with `action: 'select' | 'create'`, `todoist_project_configured` with `project_id`, `integration_connected` (both callbacks).
- Update root `CLAUDE.md` when routes change (Task 4).

## Review Focus

1. Notion broken while Notion todos is on: the headline says "Notion needs reconnecting.", the todos row says "Not sending" with "Reconnect Notion above", and the sidebar shows "Reconnect" for Notion (Task 1).
2. Leaving the Obsidian key panel by "Done", by opening another row's panel, or by navigating away: the key is gone and is not shown again; "Make a new key" is the only way to see a key (Task 3).
3. Returning from OAuth with `?pick=notion` when the callback failed or Notion is broken: no picker opens and the row offers "Reconnect Notion" (Tasks 1 and 4).
4. A picker whose list fails to load or is empty: it says so in words, still offers "Make a new one called …", and Cancel closes it (Task 3).
5. Two quick clicks on "Disconnect" or "Use this database": one request, the button disabled while it runs (Task 3).

## File Structure

| File | Responsibility |
|---|---|
| `dashboard/lib/connections.ts` (create) | states, headline, row status, sidebar places, count, `when` |
| `dashboard/lib/useConnections.ts` (create) | fetch and cache the three responses |
| `dashboard/components/connections/ConnectionsView.tsx` (create) | lead, groups, rows, Readwise line |
| `dashboard/components/connections/ConnectionRow.tsx`, `Panels.tsx` (create) | row layout; picker, question and key panels |
| `dashboard/app/integrations/page.tsx` (rewrite) | route, shell, `?pick=` |
| `dashboard/app/integrations/notion/setup/page.tsx`, `todoist/setup/page.tsx` (rewrite) | redirects |
| `dashboard/app/integrations/notion/callback/page.tsx`, `todoist/callback/page.tsx` (modify) | redirect target, restyle |
| `dashboard/components/shell/SidebarNav.tsx` (modify) | foot list and Connections count |
| `dashboard/components/OnboardingChecklist.tsx`, `app/dashboard/components/SetupWizard.tsx` (modify) | links |

---

### Task 1: Connection states and copy

**Files:**
- Create: `dashboard/lib/connections.ts`
- Test: `dashboard/__tests__/lib/connections.test.ts` (create)

**Interfaces:**
- Consumes: `IntegrationConfig`, `ObsidianStatusResponse`, `TodoistStatus` from `lib/api.ts`.
- Produces:

```ts
export type ConnectionKey = 'notion' | 'obsidian' | 'todoist' | 'ntodos';
export type ConnectionPhase = 'off' | 'half' | 'on' | 'broken';
export interface ConnectionsData { integrations: IntegrationConfig[]; obsidian: ObsidianStatusResponse | null; todoist: TodoistStatus | null }
export interface ConnectionState { key: ConnectionKey; phase: ConnectionPhase; lastSent: string | null }
export type Panel = 'notion.db' | 'notion.off' | 'obsidian.key' | 'obsidian.renew' | 'obsidian.off'
  | 'todoist.project' | 'todoist.off' | 'ntodos.db' | 'ntodos.off';
export const TARGET: Record<ConnectionKey, string>;   // notion, obsidian, todoist, notion-todos
export function connectionStates(data: ConnectionsData): Record<ConnectionKey, ConnectionState>;
export function connectionsLead(s: Record<ConnectionKey, ConnectionState>): { headline: string; line: string };
export function rowStatus(key: ConnectionKey, s: Record<ConnectionKey, ConnectionState>, data: ConnectionsData, now?: Date):
  { tone: 'ok' | 'problem' | 'soft'; label: string | null; facts: string | null };
export function sidebarPlaces(s: Record<ConnectionKey, ConnectionState>): { name: 'Notion' | 'Obsidian' | 'Todoist'; reconnect: boolean }[];
export function connectedCount(s: Record<ConnectionKey, ConnectionState>): number;
export function panelForPick(pick: string | null, s: Record<ConnectionKey, ConnectionState>): Panel | null;
export function when(iso: string, now?: Date): string;
export function joinNames(names: string[]): string;   // 'Notion', 'Notion and Obsidian', 'A, B and C'
```

Lead (mockup `connectionsView`; P = page targets that are on: Notion, Obsidian; T = todo targets that are on: Todoist, Notion; broken rows count in neither):

| Situation | headline | line |
|---|---|---|
| a row is broken | `Notion needs reconnecting.` (`Notion and Todoist need reconnecting.` for two) | `Pages still go to {P}.` or `Pages stay here for now.`, then ` Todos still go to {T}.` when T is not empty |
| P not empty | `Pages go to {P}.` | `Todos go to {T}.` or `Todos stay here.` |
| P empty, T not empty | `Pages stay here.` | `Todos go to {T}.` |
| nothing on | `Your pages stay here.` | `Connect an app and each page is sent there as soon as it is transcribed.` |

Row status (`facts` joined with ", "; `when` relative to `now`):

| Row, phase | tone, label | facts |
|---|---|---|
| Notion on | ok, `Connected` | `Last page sent {when(last_synced_at)}`, or `Nothing sent yet` |
| Notion broken | problem, `Not sending` | `Last page sent {when}` when known, else null |
| Obsidian on, `last_sync` null | soft, null | `Waiting for the plugin to fetch your pages for the first time` |
| Obsidian on | ok, `Connected` | `{n} notebooks in your vault`, `{pending} on the way` (only when > 0), `last fetched {when(last_sync)}` |
| Todoist on | ok, `Connected` | `Nothing sent yet` when `todos_synced` is 0, else `{n} todos sent`, `last one {when(last_sync)}` |
| Todoist broken | problem, `Not sending` | null |
| Notion todos on | ok, `Connected` | `Last todo sent {when}` or `Nothing sent yet` |
| Notion todos broken | problem, `Not sending` | `Reconnect Notion above` when Notion is broken, else null |
| any half set up | soft, null | `Not finished: choose a database` (Notion rows) / `Not finished: choose a project` (Todoist) |
| any off | soft, null | null |

Counts are pluralised ("1 notebook", "1 todo"). `when`: under a minute `a few moments ago`; under an hour `N minutes ago` / `1 minute ago`; same day `N hours ago`; within 6 days `on Friday`; else `on 12 November`, plus the year when it is not the current one.

`sidebarPlaces`: Notion, Obsidian, Todoist in that order, each when on or broken, `reconnect` true when broken. `connectedCount`: rows on or broken (Notion todos counts as its own). `panelForPick`: `notion` → `notion.db`, `notion-todos` → `ntodos.db`, `todoist` → `todoist.project`, only when that row's phase is `on` or `half`; anything else null.

- [ ] **Step 1: Write the failing tests**

```ts
// __tests__/lib/connections.test.ts   (now = new Date(2026, 10, 16, 12, 0); fixtures build ConnectionsData)
it('three connected', () => {
  const s = connectionStates(three);
  expect(connectionsLead(s)).toEqual({ headline: 'Pages go to Notion and Obsidian.', line: 'Todos go to Todoist.' });
  expect(connectedCount(s)).toBe(3);
  expect(sidebarPlaces(s)).toEqual([{ name: 'Notion', reconnect: false }, { name: 'Obsidian', reconnect: false }, { name: 'Todoist', reconnect: false }]);
});
it('Notion broken', () => {
  const s = connectionStates(notionBrokenWithTodos);
  expect(connectionsLead(s)).toEqual({ headline: 'Notion needs reconnecting.',
    line: 'Pages still go to Obsidian. Todos still go to Todoist.' });
  expect(rowStatus('notion', s, notionBrokenWithTodos, now)).toEqual({ tone: 'problem', label: 'Not sending', facts: 'Last page sent on 12 November' });
  expect(rowStatus('ntodos', s, notionBrokenWithTodos, now)).toEqual({ tone: 'problem', label: 'Not sending', facts: 'Reconnect Notion above' });
  expect(sidebarPlaces(s)[0]).toEqual({ name: 'Notion', reconnect: true });
});
it('only Notion broken and nothing else', () => {
  expect(connectionsLead(connectionStates(onlyNotionBroken))).toEqual({ headline: 'Notion needs reconnecting.', line: 'Pages stay here for now.' });
});
it('nothing connected', () => {
  expect(connectionsLead(connectionStates(none))).toEqual({ headline: 'Your pages stay here.',
    line: 'Connect an app and each page is sent there as soon as it is transcribed.' });
  expect(sidebarPlaces(connectionStates(none))).toEqual([]);
});
it('todos only', () => {
  expect(connectionsLead(connectionStates(todoistOnly))).toEqual({ headline: 'Pages stay here.', line: 'Todos go to Todoist.' });
});
it('pages only', () => {
  expect(connectionsLead(connectionStates(obsidianOnly)).line).toBe('Todos stay here.');
});
it('Obsidian waiting for its first fetch, then counting', () => {
  expect(rowStatus('obsidian', connectionStates(obsFresh), obsFresh, now).facts)
    .toBe('Waiting for the plugin to fetch your pages for the first time');
  expect(rowStatus('obsidian', connectionStates(three), three, now))
    .toEqual({ tone: 'ok', label: 'Connected', facts: '212 notebooks in your vault, 3 on the way, last fetched 2 minutes ago' });
});
it('Todoist sent nothing yet, then some', ...);   // 'Nothing sent yet'; '11 todos sent, last one on Friday'
it('half set up rows ask to finish', ...);        // notion entry is_enabled false -> phase 'half', facts 'Not finished: choose a database'
it('opens a picker only for a usable connection', () => {
  expect(panelForPick('notion', connectionStates(three))).toBe('notion.db');
  expect(panelForPick('notion', connectionStates(notionBrokenWithTodos))).toBeNull();
  expect(panelForPick('todoist', connectionStates(none))).toBeNull();
  expect(panelForPick('bogus', connectionStates(three))).toBeNull();
});
it.each([
  [new Date(2026, 10, 16, 11, 59, 40), 'a few moments ago'],
  [new Date(2026, 10, 16, 11, 58), '2 minutes ago'],
  [new Date(2026, 10, 16, 9, 0), '3 hours ago'],
  [new Date(2026, 10, 13, 9, 0), 'on Friday'],
  [new Date(2026, 10, 2, 9, 0), 'on 2 November'],
  [new Date(2025, 10, 2, 9, 0), 'on 2 November 2025'],
])('when(%s)', (d, text) => expect(when(d.toISOString(), now)).toBe(text));
```

- [ ] **Step 2: Run to verify they fail**

Run: `npm test -- connections`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement** `lib/connections.ts`. Dates use `Intl.DateTimeFormat('en-GB', ...)`.

- [ ] **Step 4: Run the checks**

Run: `npm test -- connections && npm run lint`
Expected: green.

- [ ] **Step 5: Commit**

```bash
git add dashboard/lib/connections.ts dashboard/__tests__/lib/connections.test.ts
git commit -m "feat(dashboard): connection states, headline and row copy"
```

---

### Task 2: One hook for the screen and the sidebar

**Files:**
- Create: `dashboard/lib/useConnections.ts`
- Modify: `dashboard/components/shell/SidebarNav.tsx`
- Test: `dashboard/__tests__/lib/useConnections.test.ts` (create), `dashboard/__tests__/components/shell/AppShell.test.tsx` (extend; mock `lib/useConnections`)

**Interfaces:**
- Consumes: `getIntegrations`, `getObsidianStatus`, `getTodoistStatus` (`lib/api.ts`); `useApiToken`; Task 1.
- Produces:

```ts
export const CONNECTIONS_TTL_MS = 60_000;
export function useConnections(enabled?: boolean): {
  data: ConnectionsData | null; states: Record<ConnectionKey, ConnectionState> | null;
  loading: boolean; error: string | null; reload: () => Promise<void>;
};
export function invalidateConnections(): void;   // drops the cache; mounted hooks refetch
```

Fetches the three in parallel; a failing Obsidian or Todoist status becomes `null` (as today), a failing list is the `error`. Module-level cache with a timestamp and one shared in-flight promise; subscribers re-render through `useSyncExternalStore`.

`SidebarNav` (mockup `.foot`): above the quota line, an `h3` "Where your pages go" (soft, 13 px, sentence case) and a list: one item per `sidebarPlaces` entry, the name and, right-aligned, soft "Up to date" or `status-wait` bold "Reconnect" (a link to `/integrations`); with no entries, one item "Nothing connected yet". Nothing is rendered until the first load returns. The "Connections" link shows `connectedCount` right-aligned when above 0.

- [ ] **Step 1: Write the failing tests**

```ts
// useConnections.test.ts
it('fetches the three responses once for two mounts', ...);        // getIntegrations called once
it('treats a failing Obsidian or Todoist status as not connected', ...);
it('refetches after invalidateConnections', ...);
it('refetches when the cache is older than a minute', ...);        // fake timers
```

```tsx
// AppShell.test.tsx (extend)
it('lists where pages go with their state', ...);   // 'Where your pages go', 'Notion' + 'Reconnect' link to /integrations, 'Obsidian' + 'Up to date'
it('says nothing is connected yet', ...);
it('shows the number of connections', ...);         // link 'Connections 3'
```

- [ ] **Step 2: Run to verify they fail**

Run: `npm test -- useConnections AppShell`
Expected: FAIL.

- [ ] **Step 3: Implement** the hook and the sidebar parts.

- [ ] **Step 4: Run the checks**

Run: `npm test && npm run lint`
Expected: green apart from the known failures.

- [ ] **Step 5: Commit**

```bash
git add dashboard/lib/useConnections.ts dashboard/components/shell/SidebarNav.tsx dashboard/__tests__/lib/useConnections.test.ts dashboard/__tests__/components/shell/AppShell.test.tsx
git commit -m "feat(dashboard): sidebar shows where pages go, from one connections hook"
```

---

### Task 3: Connections screen

**Files:**
- Create: `dashboard/components/connections/ConnectionsView.tsx`, `dashboard/components/connections/ConnectionRow.tsx`, `dashboard/components/connections/Panels.tsx`
- Test: `dashboard/__tests__/components/connections/ConnectionsView.test.tsx` (create)

**Interfaces:**
- Consumes: Tasks 1 and 2; from `lib/api.ts`: `getNotionOAuthUrl`, `listNotionDatabases`, `selectNotionDatabase`, `createNotionDatabase`, `testIntegrationConnection`, `deleteIntegration`, `enableObsidian`, `regenerateObsidianKey`, `disableObsidian`, `getTodoistOAuthUrl`, `getTodoistProjects`, `createTodoistProject`, `setTodoistProject`, `disconnectTodoist`; `trackEvent`.
- Produces:

```tsx
export function ConnectionsView(props: { initialPanel?: Panel | null; now?: Date }): JSX.Element;
export function ConnectionRow(props: { name: string; children: React.ReactNode }): JSX.Element;   // mockup section.cx
export function PickerPanel(props: { title: string; note: string | null; load: () => Promise<{ id: string; name: string }[]>;
  current: string | null; freshName: string; go: string;
  onPick: (choice: { id: string; name: string } | { create: string }) => Promise<void>; onCancel: () => void }): JSX.Element;
export function AskPanel(props: { title: string; body: string; yes: string; no: string;
  onYes: () => Promise<void>; onNo: () => void }): JSX.Element;
export function KeyPanel(props: { apiKey: string; onDone: () => void }): JSX.Element;
```

One panel is open at a time (`Panel | null` in `ConnectionsView`); opening another closes the current one, and closing `obsidian.key` drops the key from state. Every async action disables its button while it runs, shows its error in a `status-wait` line inside the panel or row, and ends with `invalidateConnections()`.

Lead and groups: `h1` / `p` from `connectionsLead`; `h3` group "Pages" with soft "Sent as soon as they are transcribed"; rows Notion, Obsidian; `h3` group "Todos" with soft "Lines you wrote with a box in front"; rows Todoist, Notion; last, a soft paragraph "Readwise, for highlights, is planned and not built yet."

Rows (sentence, status line from `rowStatus`: label chip green or terracotta, soft facts; actions):

| Row, phase | sentence | actions |
|---|---|---|
| Notion off | `Each notebook becomes a page in a Notion database of your choice, and grows as you write.` (soft) | btn `Connect Notion` (OAuth) |
| Notion half | same as on | btn `Choose a database` (`notion.db`), `Disconnect` (`notion.off`) |
| Notion on | `Each notebook is a page in your Notion database.` | `Change database` (`notion.db`), `Check the connection`, `Disconnect` (soft, `notion.off`) |
| Notion broken | `rMirror can no longer reach your Notion. Pages are still transcribed and kept here.` | btn `Reconnect Notion` (OAuth), `Disconnect` |
| Obsidian off | `The rMirror plugin in Obsidian saves each notebook as a Markdown file in your vault. You connect it with a key.` (soft) | btn `Connect Obsidian` (enable, then `obsidian.key`) |
| Obsidian on | `The rMirror plugin in Obsidian saves each notebook as a Markdown file in your vault.` | `Make a new key` (`obsidian.renew`), `Disconnect` (`obsidian.off`) |
| Todoist off | `Each todo becomes a task in a Todoist project of your choice.` (soft) | btn `Connect Todoist` (OAuth) |
| Todoist half | same as on, without the project | btn `Choose a project`, `Disconnect` |
| Todoist on | `Each todo is a task in your Todoist project <b>{project_name}</b>. A box ticked on paper arrives as done.` | `Change project`, `Disconnect` |
| Todoist broken | `rMirror can no longer reach your Todoist. Todos are still kept here.` | btn `Reconnect Todoist` (OAuth), `Disconnect` |
| Notion todos off | `Todos get a Notion database of their own, apart from your pages.` plus ` Connect Notion for pages first.` unless Notion is on (soft) | quiet btn `Send todos to Notion` (`ntodos.db`) when Notion is on; else none |
| Notion todos half | as on | btn `Choose a database`, `Stop sending` |
| Notion todos on | `Each todo is a row in your Notion database.` | `Change database`, `Check the connection`, `Stop sending` (soft, `ntodos.off`) |
| Notion todos broken | as on | `Stop sending` |

Panels (copy exactly; pickers list radio options, the first or the current one checked, then `Make a new one called “{freshName}”`):

| Panel | title | note / body | buttons (yes, no) |
|---|---|---|---|
| `notion.db` | `Which Notion database should your pages go to?` | on: `Pages already sent stay in the old database.`; half: `You get here after allowing rMirror in Notion.` | `Use this database`, `Cancel` |
| `ntodos.db` | `Which Notion database should your todos go to?` | `Keep it separate from the one for pages.` | `Use this database`, `Cancel` |
| `todoist.project` | `Which Todoist project should your todos go to?` | on: `Todos already sent stay where they are.`; half: `You get here after allowing rMirror in Todoist.` | `Use this project`, `Cancel` |
| `notion.off` | `Disconnect Notion?` | `Pages already in Notion stay there. New pages stop going to Notion.` | `Disconnect`, `Keep connected` |
| `obsidian.renew` | `Make a new key?` | `The current key stops working. Obsidian fetches nothing until you paste in the new one.` | `Make a new key`, `Keep the current key` |
| `obsidian.off` | `Disconnect Obsidian?` | `The files already in your vault stay. The plugin stops fetching new pages.` | `Disconnect`, `Keep connected` |
| `todoist.off` | `Disconnect Todoist?` | `Tasks already in Todoist stay there. New todos stay in rMirror only.` | `Disconnect`, `Keep connected` |
| `ntodos.off` | `Stop sending todos to Notion?` | `Todos already in Notion stay there.` | `Stop sending`, `Keep sending` |
| `obsidian.key` | `Paste this key into the rMirror plugin in Obsidian` | `You find the field in Obsidian under Settings, rMirror. The key is shown only this once.` then the key in a monospace block | `Copy key` (reads `Copied` after a successful copy), `Done` |

Picker loading line: `Loading your Notion databases…` / `Loading your Todoist projects…`; load failure: `Couldn’t load the list: {message}` (the "make a new one" option and Cancel stay); empty list: only the "make a new one" option. Picks: Notion choice → `selectNotionDatabase(token, id, 'notebooks' | 'todos')`, `trackEvent notion_database_configured {action:'select'}`; create → `createNotionDatabase(token, freshName, type)`, `{action:'create'}`; Todoist choice → `setTodoistProject(token, id, name)`; create → `createTodoistProject(token, freshName)` then `setTodoistProject`; both `trackEvent todoist_project_configured {project_id}`. Disconnects: `deleteIntegration(token, 'notion' | 'notion-todos')`, `disableObsidian`, `disconnectTodoist`, each `trackEvent integration_disconnected {service}`. Connect: OAuth URL then `window.location.href`, `trackEvent integration_setup_started {service}`; Obsidian `enableObsidian` then the key panel. Check: `testIntegrationConnection(token, 'notion' | 'notion-todos')`; success line (green, bold) `Notion answered. rMirror can write to {details.database_title}.`; failure line (terracotta) `Notion did not answer: {message}`.

- [ ] **Step 1: Write the failing tests**

```tsx
// ConnectionsView.test.tsx (mock lib/api, lib/analytics, useApiToken; feed useConnections through its module cache or a mock)
it('states where things go', ...);                                    // h1 'Pages go to Notion and Obsidian.'
it('groups rows under Pages and Todos and ends on Readwise', ...);
it('asks before disconnecting, inside the row, without window.confirm', async () => {
  const confirmSpy = vi.spyOn(window, 'confirm');
  fireEvent.click(within(row('Todoist')).getByRole('button', { name: 'Disconnect' }));
  expect(within(row('Todoist')).getByRole('heading', { name: 'Disconnect Todoist?' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Keep connected' }));
  expect(disconnectTodoist).not.toHaveBeenCalled();
  fireEvent.click(within(row('Todoist')).getByRole('button', { name: 'Disconnect' }));
  fireEvent.click(within(row('Todoist')).getByRole('button', { name: 'Disconnect' }));   // the panel's yes
  await waitFor(() => expect(disconnectTodoist).toHaveBeenCalledTimes(1));
  expect(trackEvent).toHaveBeenCalledWith({ name: 'integration_disconnected', data: { service: 'todoist' } });
  expect(confirmSpy).not.toHaveBeenCalled();
});
it('picks a Notion database from the list or makes a new one', ...);   // radio 'Reading list' -> selectNotionDatabase(tok,'db2','notebooks'); 'Make a new one called “rMirror”' -> createNotionDatabase(tok,'rMirror','notebooks')
it('shows the Obsidian key once', ...);                                 // Connect Obsidian -> key shown, 'Copy key' -> clipboard + 'Copied'; 'Done' -> key gone, not in the document
it('shows a broken Notion with Not sending and Reconnect', ...);
it('names the database after a check', ...);                            // 'Notion answered. rMirror can write to Notebooks.'
it('says so when a picker list cannot load', ...);                       // 'Couldn’t load the list: boom' and the create option remain
it('disables a button while its request runs', ...);
it('opens the panel given as initialPanel', ...);                       // initialPanel 'todoist.project' -> 'Which Todoist project should your todos go to?'
```

- [ ] **Step 2: Run to verify they fail**

Run: `npm test -- ConnectionsView`
Expected: FAIL, modules not found.

- [ ] **Step 3: Implement** the three component files (mockup CSS "Connections": 150 px name column on desktop, one column under 640 px, panel on `muted` with 10 px radius, buttons full width on phones).

- [ ] **Step 4: Run the checks**

Run: `npm test -- ConnectionsView && npm run lint`
Expected: green.

- [ ] **Step 5: Commit**

```bash
git add dashboard/components/connections dashboard/__tests__/components/connections
git commit -m "feat(dashboard): Connections screen with in-row pickers and questions"
```

---

### Task 4: Routes, redirects and callbacks

**Files:**
- Modify: `dashboard/app/integrations/page.tsx` (rewrite), `dashboard/app/integrations/notion/setup/page.tsx` (rewrite), `dashboard/app/integrations/todoist/setup/page.tsx` (rewrite), `dashboard/app/integrations/notion/callback/page.tsx`, `dashboard/app/integrations/todoist/callback/page.tsx`, `dashboard/components/OnboardingChecklist.tsx` (the Notion step's `href`), `dashboard/app/dashboard/components/SetupWizard.tsx` (the "Connect Notion" link), `CLAUDE.md` (root)
- Test: `dashboard/__tests__/app/integrations-routes.test.tsx` (create)

**Interfaces:**
- Consumes: `ConnectionsView` (Task 3), `panelForPick` (Task 1), `useConnections` (Task 2).
- Produces:

```ts
// app/integrations/notion/setup/page.tsx and todoist/setup/page.tsx (server components)
export function setupRedirect(params: { type?: string | string[] }): string;   // exported from the notion page module
// '/integrations?pick=notion-todos' for type=todos, '/integrations?pick=notion' otherwise; todoist: '/integrations?pick=todoist'
```

`/integrations`: client page in `Suspense`, `<AppShell>` (loading and error render inside the shell: the existing `Skeleton` lines, or the error with "Try again" calling `reload`), then `<ConnectionsView initialPanel={...} />` where the panel is `panelForPick(searchParams.get('pick'), states)` once states are loaded; after reading it, `router.replace('/integrations')`. The old `?success=true` is ignored.

Setup pages: server components that `redirect(setupRedirect(await searchParams))` (`next/navigation`; Next 15 passes `searchParams` as a promise).

Callback pages: on success `invalidateConnections()`, `trackEvent integration_connected` (kept), then `router.replace('/integrations?pick=notion')` / `('/integrations?pick=todoist')` at once (no two-second wait). Copy: loading `Connecting to Notion…` / `Connecting to Todoist…` with an ink spinner; error `Couldn’t connect to Notion.` / `Couldn’t connect to Todoist.`, the message soft, and a button `Back to Connections`. No coloured circles or brand-named classes.

`OnboardingChecklist` Notion step `href` and the `SetupWizard` "Connect Notion" link become `/integrations`.

- [ ] **Step 1: Write the failing tests**

```tsx
// __tests__/app/integrations-routes.test.tsx
it.each([
  [{ type: 'todos' }, '/integrations?pick=notion-todos'],
  [{ type: 'notebooks' }, '/integrations?pick=notion'],
  [{}, '/integrations?pick=notion'],
])('notion setup redirects %j', (params, url) => expect(setupRedirect(params)).toBe(url));
it('the Notion callback returns to the database picker', ...);   // mock notionOAuthCallback ok -> replace('/integrations?pick=notion')
it('the Todoist callback returns to the project picker', ...);
it('a failed callback offers the way back', ...);                // 'Couldn’t connect to Notion.' + button 'Back to Connections'
```

- [ ] **Step 2: Run to verify they fail**

Run: `npm test -- integrations-routes`
Expected: FAIL.

- [ ] **Step 3: Implement** the five route files and the two links.

- [ ] **Step 4: Run the checks**

Run: `npm test && npm run lint && npm run build` (build command as in Global Constraints); `grep -rn "integrations/notion/setup\|integrations/todoist/setup" app components lib` finds only the two redirect pages; `grep -rn "confirm(" app/integrations components/connections` finds nothing.
Expected: green apart from the known failures.

- [ ] **Step 5: Look at it**

Backend on local SQLite, dashboard on the `dashboard` launch config (port 3000). With no connections, then with Obsidian enabled (key panel, Done, Make a new key), then with rows seeded in `integration_configs` for Notion (one with a config that cannot be decrypted, for "broken") and Todoist (`is_enabled` false for "half"): screenshot at 1440 px and 375 px next to the mockup's three preview states; open each panel; check the sidebar foot and count on `/dashboard`; open `/integrations/notion/setup?type=todos` and `/integrations/todoist/setup` and see the redirect. Real OAuth is not run locally; say so in the commit body.

- [ ] **Step 6: Update root `CLAUDE.md`**: in the Dashboard gotchas, one line: Connections live at `/integrations`; the old setup pages redirect to `/integrations?pick=notion|notion-todos|todoist`, which opens the picker in the row; the OAuth callbacks return there.

- [ ] **Step 7: Commit**

```bash
git add dashboard/app/integrations dashboard/components/OnboardingChecklist.tsx dashboard/app/dashboard/components/SetupWizard.tsx dashboard/__tests__/app/integrations-routes.test.tsx CLAUDE.md
git commit -m "feat(dashboard): Connections at /integrations; setup pages become in-row pickers"
```
