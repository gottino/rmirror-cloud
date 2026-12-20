# Dashboard Redesign Roadmap

**Goal:** Replace the current dashboard with the chosen design direction in one release.

**Spec:** `docs/superpowers/specs/2026-12-20-dashboard-redesign-design.md`
**Visual reference:** `docs/design-directions/merged.html`

This is the map across phases. Each phase gets its own detailed plan, written when the phase starts, because later phases build on the names and components earlier ones produce. Phase 1 is planned in detail in `2026-12-20-dashboard-redesign-1-foundation-library.md`.

## How the work is organised

- **Integration branch `redesign`,** cut from `origin/main`. Every phase is a branch and a draft PR into `redesign`. The user merges. Nothing reaches `main`, staging or production until Phase 8.
- **Keep `redesign` current:** merge `origin/main` into it at the start of every phase, so the final switch is not one large conflict.
- **Worktree under `~/Code/`.** The checkout in `~/Documents/Development/rmirror-cloud` was 108 commits behind `origin/main` on 2026-12-20; do not plan from it.
- **Seeing it while it is built:** locally only (`npm run dev` in `dashboard/`, backend on SQLite). Staging deploys from `main`, so the redesign cannot be seen with real notebooks before Phase 8 unless backend parts are merged to `main` earlier. That is possible for the additive backend work in Phases 2 to 5 and is the user's call.
- **Every phase ends with evidence:** `npm run lint`, `npm test`, `npm run build`, backend `ruff` and `pytest` where the backend changed, and screenshots at 1440 px and 375 px next to the same screen in the mockup.

## Phases

| # | Phase | Delivers | Backend work | Depends on |
|---|---|---|---|---|
| 1 | Foundation and library | palette, fonts, wordmark; app shell with folder-filter sidebar and phone drawer; Cards, List; notebook page | none | none |
| 2 | Page titles and destinations | title and written date per page; "sent to" per page and notebook; shown on cards, list rows and notebook pages | migration `pages.title`, `pages.written_on`; derive after transcription; backfill job; fields on page and tree responses; destinations from `sync_records` | 1 |
| 3 | Stream | Stream tab as home: grouped pages, page states, quiet day, first sync | `GET /pages/recent` (cursor, folder filter, text, title, notebook, status, destinations) | 2 |
| 4 | Search results | grouped page matches, name-only list, date filters, no-results state | title and date on `MatchedPage` | 2 |
| 5 | Todos | Todos view with Open / Done / All, tick, folder filter, link to page | extend `GET /todos` (notebook name and path, date sort, total, written date, folder filter, destination); dashboard client for todos | 1 (2 for titles) |
| 6 | Connections | regrouped screen; pickers and disconnect questions in the row; Obsidian key once | none (existing endpoints) | 1 |
| 7 | Remaining screens | restyle, layout kept: account menu, Settings, Billing, Data & Privacy, onboarding checklist, setup wizard, dialogs, quota notices, PDF viewer, admin, `/agent`, sign-in, legal layout; emails follow the palette; styleguide page; leftover brand-named tokens removed | none | 1 |
| 8 | Switch-over | full pass on phone and desktop, keyboard and contrast check, Playwright suite, `redesign` merged to `main`, hand test on staging, production deploy by the user; `CLAUDE.md` design section rewritten | none | all |

Phases 4, 5, 6 and 7 do not depend on each other and can be built in any order, or side by side in separate sessions, once Phase 2 is merged into `redesign`.

## Decisions each later plan has to make (not decided yet)

- **Phase 2:** whether an untitled page shows "page N" only or also its first line of text; how the backfill is run on production (it rewrites nothing, but touches every transcribed page).
- **Phase 3:** how far back the Stream goes and how it pages; what "first sync" means in data (the mockup groups by notebook when many pages arrive at once).
- **Phase 5:** whether ticking in the Todos view updates on its own while the view is open (a short poll is enough to start). Two-way sync is a separate plan and not required for this phase.
- **Phase 6:** the setup pages (`/integrations/notion/setup`, `/integrations/todoist/setup`) become in-row pickers; the OAuth callback pages stay and redirect back to the Connections screen with the picker open.
- **Phase 7:** where "Beta feedback", "Support", "Admin" and "Analytics" live. Phase 1 moves them from the sidebar into the account menu as a working default.
- **Phase 8:** whether the landing page, which stays in the old look, needs a holding fix (wordmark at least) before the switch.

## Risks

- **Long-running branch.** `main` keeps moving (108 commits in the weeks before this plan). Mitigation: the merge at every phase start, and Phase 1 keeps existing data hooks and API calls untouched.
- **Titles may be unreliable.** If real transcripts yield few titles, the Stream leans on the fallback ("Notebook page N"). Phase 2 measures this on real data before Phase 3 depends on it.
- **Fonts.** Two web fonts are loaded where there were none. Phase 1 self-hosts them through `next/font`, so the content security policy does not change; Phase 8 checks page weight.
- **Emails share the colour tokens.** Changing the palette changes the emails. Phase 1 regenerates them and updates their golden files on the branch; they change for users only at the switch-over.
