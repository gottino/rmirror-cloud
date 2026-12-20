# Two-way todo status sync: design

Date: 2026-12-20. Status: agreed in conversation, not built.

## Why

A todo written on the reMarkable reaches Todoist and Notion today, and a tick
in rMirror or on paper follows it there. Nothing comes back: a task closed in
Todoist or Notion stays open in rMirror and in the other app. The goal is that
done / not done is the same in rMirror, Todoist and Notion within seconds of a
change in any of them.

## What exists (read from the code on 2026-12-20)

- `PATCH /todos/{id}` saves `completed` and calls `queue_todo_sync`, which
  queues the todo for every enabled todo target (`todoist`, `notion-todos`) at
  priority 2.
- The sync worker polls `sync_queue` every 5 seconds and sends the todo's
  current state. `sync_records` keeps, per todo and target, the external id
  (Todoist task id, Notion page id), the hash of what was sent and
  `{"completed": bool}` in `metadata_json`.
- Paper: `extract_page_todos` completes a todo when its box is ticked. It never
  reopens one.
- Notion todos: `NotionTodosSyncTarget.update_item` writes the `Completed`
  checkbox and sets `Status` (or `Workflow`) to "Done" or "Not started" on
  every update. This resets a status such as "In progress" whenever an open
  todo is updated.
- No endpoint receives events from Todoist or Notion.

## Decisions

1. **Receive changes by webhook.** One endpoint per service, signature
   verified, no login. Todoist: `item:completed`, `item:uncompleted`. Notion:
   `page.properties_updated`.
2. **State, not events.** An incoming change is applied only if it differs
   from the todo's current state. Our own writes echo back as events with the
   state we already have and are dropped. The last change wins.
3. **Pass on to the other target only** for Todoist. A change from Notion is
   also queued back to Notion, so the outbound write makes `Completed` and the
   status agree.
4. **Notion status, option A.** "In progress" lives in Notion only.
   - Done means: the status option is in Notion's "Complete" group. For a
     `Workflow` select (databases rMirror created) it means the option is named
     "Done". Without either property it is the `Completed` checkbox.
   - Outbound, rMirror reads the Notion page first and writes the status only
     when Notion's done-ness differs from the todo's: to "Done" (or the first
     option of the Complete group), or to "Not started" (or the first option of
     the To-do group). Otherwise the status is left alone.
   - The `Completed` checkbox is always written.
   - Inbound, if checkbox and status disagree, the property named in the
     event's `updated_properties` decides; if both or neither are named, the
     status decides.
5. **Paper acts only when the box changes.** A new column `paper_completed`
   stores what the page last showed. Extraction completes a todo only when the
   box goes from not ticked to ticked. A todo reopened in an app stays open
   when its page is transcribed again.
6. **Near instant.** The worker is woken when a todo is queued, instead of
   waiting for its 5-second poll. Notion batches repeated property changes on
   one page for up to a minute; that cannot be tuned.
7. **Missed events.** A periodic comparison per user and target catches what
   webhooks lost.
8. **Deleted elsewhere.** A task deleted in Todoist or a page trashed in
   Notion changes nothing in rMirror.

## Not in scope

- Syncing todo text from Todoist or Notion back to rMirror.
- An "in progress" state in rMirror or Todoist (option B).
- Ticking a box on the reMarkable from the cloud: not possible.
- The dashboard Todos view and its live refresh: that view does not exist in
  production yet and belongs to the redesign.
- Recurring Todoist tasks (Todoist sends `item:updated` for those).

## Manual setup this needs (the user does these)

- Todoist app console: set the webhook URL to
  `https://<host>/api/v1/webhooks/todoist`, events `item:completed` and
  `item:uncompleted`. One URL per Todoist app, so staging needs its own app if
  it shares one with production today (not checked).
- Notion integration settings: add a webhook subscription to
  `https://<host>/api/v1/webhooks/notion` for `page.properties_updated`, then
  paste the verification token Notion sends into Notion and into the server's
  `.env` as `NOTION_WEBHOOK_VERIFICATION_TOKEN`.

## Unverified

- Todoist signs with the app's client secret according to the Todoist SDK
  docs; one secondary source names a separate verification token.
- Notion's "first change arrives immediately" timing is from its changelog.
- Whether Notion's status group names are always "To-do", "In progress",
  "Complete" in the API.
- All three are checked in the plan's hand test on staging.
