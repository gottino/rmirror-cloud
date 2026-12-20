# Two-way todo status: one-time setup and hand test

Ticking a todo in rMirror, Todoist or Notion should show up in the other two.
Todoist and Notion tell rMirror about changes through webhooks; an hourly job
catches anything a webhook missed. The code is deployed with the normal
workflow. The two steps below are done once per environment (staging and
production each have their own), by a person, in the provider consoles.

Use `rmirror.io` for production and `staging.rmirror.io` for staging. Staging
needs its own Todoist app and its own Notion subscription, because each one has
its own URL.

## Before you start

**Deploy while the sync queue is idle.** The migration for this feature builds
two indexes without `CONCURRENTLY` (writes to `sync_records` and `todos` wait
while they build) and fills the new `todos.paper_completed` column with one
`UPDATE` over every todo. Both take well under a second at today's sizes, but
they lock those tables while they run, so do not deploy in the middle of a big
sync. Check the queue first: `curl -s https://<host>/api/health` lists the
`sync_queue` counts.

**Which URL to use.** The repo shows two public routes to the backend on
production (`backend/config/nginx/rmirror-production.conf`): `/api/...` (nginx
strips `/api`, so `/api/v1/x` reaches the backend as `/v1/x`) and `/v1/...`
(passed through unchanged). The nginx server block for staging is not in the
repo, so nothing here proves that staging serves `/v1/...`. The dashboard is
built against `https://staging.rmirror.io/api/v1` and
`https://rmirror.io/api/v1` (`.github/workflows/deploy-*.yml`), so this
runbook uses `/api/v1/...` everywhere; it is the form the repo shows working on
both. Check it before you start (a healthy answer is JSON with
`"status": "healthy"`):

```
curl -i https://staging.rmirror.io/api/health
curl -i https://staging.rmirror.io/api/v1/webhooks/todoist   # 405 (it only accepts POST) means the route is reachable
```

If either does not answer from the backend, stop and fix the proxy first.

**Restart commands** (the services are systemd units on the one server):

- production: `sudo systemctl restart rmirror`
- staging: `sudo systemctl restart rmirror-staging`

## Todoist

The Todoist webhook needs no handshake. It is signed with the Todoist app's
client secret, which rMirror already uses for the Todoist connection
(`TODOIST_CLIENT_SECRET` in the server's `.env`).

1. Open the Todoist app console and select the app for this environment.
2. Set the webhook callback URL to `https://<host>/api/v1/webhooks/todoist`.
3. Enable the events "item:completed" and "item:uncompleted" and save.
4. Make sure `TODOIST_CLIENT_SECRET` is set on the server. Until it is, the
   route answers 503. After changing `.env`, restart the backend (see above).

## Notion

The two admin routes below need an admin Clerk session. Opening the URL in a
signed-in browser tab is not enough: the routes want an `Authorization` header,
which a plain page load does not send. Send it with `curl`:

1. In your browser, sign in to the dashboard of this environment
   (`https://<host>`) as an admin. Open the developer tools console and run
   `await window.Clerk.session.getToken()`. Copy the token it prints. It is a
   session token that expires after about a minute: get a fresh one right
   before each call, keep it in your shell only (for example
   `TOKEN='<paste here>'`, with a leading space so your shell history skips it,
   or after `unset HISTFILE`), and do not paste it anywhere else.
2. Ask for the setup URL:

   ```
   curl -s -H "Authorization: Bearer $TOKEN" https://<host>/api/v1/admin/notion-webhook-setup-url
   ```

   It answers `{"url": "/v1/webhooks/notion?setup=...", "expires_in": 1800}`:
   only the path and query. The `setup` value is valid for 30 minutes. Build
   the full URL as `https://<host>/api` + that path, that is
   `https://<host>/api/v1/webhooks/notion?setup=...`, with `<host>` being
   `rmirror.io` or `staging.rmirror.io`.
3. In Notion, create the webhook subscription with exactly that full URL and
   subscribe to page property updates.
4. Notion sends a verification token to the URL. Read it (with a fresh `TOKEN`):

   ```
   curl -s -H "Authorization: Bearer $TOKEN" https://<host>/api/v1/admin/notion-webhook-token
   ```

   If it answers 404, call it again a few times: production runs two processes
   and only one of them received the token. The answer also carries
   `refused_attempts`, the number of other handshake attempts that were refused
   (a second handshake with a different token is refused with 409). Anything
   above zero means someone else tried: start over with a new setup URL.
5. Paste the token into Notion to verify the subscription. Only a token Notion
   accepted goes into the server's `.env` as
   `NOTION_WEBHOOK_VERIFICATION_TOKEN`. Then restart the backend:
   `sudo systemctl restart rmirror` (production) or
   `sudo systemctl restart rmirror-staging` (staging). Until the token is set,
   `POST /api/v1/webhooks/notion` answers 503.

Never put the session token or the verification token in a ticket, a chat or a
commit.

## Hand test (staging)

Use a todo that is already synced to both Todoist and Notion.

| Do this | Expect |
|---|---|
| Close the task in Todoist | Done in rMirror (`GET /todos/{id}`) and in Notion within about 10 seconds |
| Reopen it in Todoist | Open in both; Notion status "Not started" |
| Set the Notion status to "In progress" | Nothing changes in rMirror or Todoist |
| Change the todo's text through `PATCH /todos/{id}` | Notion status is still "In progress" |
| Set the Notion status to "Done" | Done in rMirror and Todoist; Notion checkbox ticked |
| Untick the Notion checkbox | Open everywhere; status "Not started" |
| `PATCH /todos/{id}` with `completed: true` | Done in Todoist and Notion within about 2 seconds |
| Read the backend log (`journalctl -u rmirror-staging`) during all of this | The same todo is not synced over and over (no loop) |

Write down what you saw for the three points the design left unverified: that
Todoist signs with the client secret as assumed, how long Notion takes to
deliver an event, and the names of Notion's status groups ("To-do",
"In progress", "Complete").

## If a webhook is missed

Nothing to do. Once an hour the backend reads the todo states of the last two
hours from Todoist and Notion and applies every difference. A todo that is gone
remotely, or whose change here is still waiting to be sent, is left alone.
Look for "Todo reconcile" lines in the backend log (`sudo journalctl -u rmirror`
or `-u rmirror-staging`). A run that changes nothing and fails nowhere writes no line,
so a quiet log is normal.
