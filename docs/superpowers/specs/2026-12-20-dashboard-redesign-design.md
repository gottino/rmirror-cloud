# Dashboard redesign: design

Date: 2026-12-20. Status: direction chosen through mockups, not built.
Reference mockup: `docs/design-directions/merged.html` (serve the folder on a
local port; launch config `design-directions`, port 3003). The mockup is the
visual reference for every screen named here. It is a static prototype with
invented data; where it and this note disagree, this note wins.

## Why

The current dashboard works but looks generic. The brief was a design with its
own personality, inspired by (not copied from) a Moleskine, Bear and Field
Notes. The point of rMirror is that handwriting becomes useful text, so the
transcript is the hero and the handwritten original is shown only on request.

## The direction

- **Home is a Stream:** pages as they arrive, newest first, each ending on
  where it was sent. Consecutive pages from one notebook are grouped.
- **Three tabs:** Stream, Cards, List. Cards and List are today's two notebook
  views.
- **Sidebar folders are a filter,** as today: top level shows all notebooks,
  each level narrows to the notebooks below it. The filter applies to Stream,
  Cards, List, Todos and search.
- **Type:** Bricolage Grotesque for headings only; Hanken Grotesk for
  interface and transcript. No serif.
- **Colour means status only.** Green (`#2f6a4f` on `#e8f0e9`) = sent /
  connected. Terracotta (`#a8442f`) = being transcribed, or a problem.
  Everything else is ink on paper: `#1d1c1a` on `#fdfcf9`, chrome `#f2f0eb`,
  raised `#e6e3db`, soft text `#756f64`, lines `#e4e0d7`.
- **Wordmark:** the handwritten "rM" mark (`docs/design-directions/rm-mark.svg`)
  running into typeset "irror".
- **Words:** "transcribed", never "OCR" or "read". Sentence case. A headline
  states the situation ("12 open todos.", "Pages go to Notion and Obsidian.").
- **Avoid:** all-caps labels, a rounded card with a coloured left edge, arrows
  on buttons, letter-in-a-square logos, identical card kits.
- Light first. Dark mode is a later round.

## Screens

| Screen | What it shows | New backend needed |
|---|---|---|
| Stream | recent pages across notebooks with transcript, title, where sent; states: being transcribed, waits for allowance, couldn't be transcribed, no handwriting; quiet day; first sync grouped by notebook | recent-pages endpoint; page titles; destinations per page |
| Cards / List | notebooks grouped by date with counts, capped with "Show all N in …"; card = name, latest title, excerpt as plain text, state, date, where sent | latest title and destinations per notebook |
| Notebook | breadcrumb, facts (pages, last synced, created, sent to), pages as transcript with "Original page" and "Copy as Markdown", export, in-notebook search, delete | titles, destinations |
| Todos | Open / Done / All with counts; todos grouped under the page they came from; tick; where sent; "Go to the page" | `GET /todos` extended (notebook name and path, date sort, total, written date, folder filter, destination) |
| Search | page matches grouped by notebook with highlighted snippets; notebooks matched by name in a compact list; date filters; folder scope; no-results state | page title and date on matched pages |
| Connections | Pages (Notion, Obsidian) and Todos (Todoist, Notion); status from today's API; database / project pickers and disconnect questions in the row; Obsidian key shown once; Readwise as one line | none |

## Page titles

A page's title is its first heading (the transcription prompt turns an
underlined line into a heading) and its date is the first handwritten date
(the prompt writes it as its own `**Date: dd-mm-yyyy**` line). This is the
user's own convention; other users write differently, so every screen has a
fallback: notebook name plus "page N", and the synced date. How reliably real
pages yield a title is untested.

## Decisions taken with the user on 2026-12-20

1. **One switch-over.** Everything is built on a long-running branch and
   replaces the current dashboard in one release. Nothing ships before.
2. **Screens without a mockup are restyled, layout kept:** account menu,
   Settings, Billing, Data & Privacy, onboarding, setup wizard, PDF viewer,
   dialogs, quota notices, admin, agent bridge page, sign-in.
3. **Library first:** shell, Cards, List and notebook page before Stream, then
   Todos, Search and Connections.

## Not in scope

- The landing page (decided earlier: left out) and dark mode.
- A third todo state in rMirror.
- Two-way todo sync: its own plan,
  `docs/superpowers/plans/2026-12-20-todo-two-way-sync.md`.
- The Mac app and the agent web UI.

## Known gaps in the current product, found while comparing (not fixed here unless a phase says so)

- Notebook header and delete dialog disagree on page count (18 vs 19).
- Settings says "FREE" where Billing says "Beta Tier"; Billing still says
  "Launching March 2026".
- Notebook cards show raw Markdown in the excerpt.
