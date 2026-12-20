# Two-way todo status: one-time setup and hand test

Ticking a todo in rMirror, Todoist or Notion should show up in the other two.
Todoist and Notion tell rMirror about changes through webhooks; an hourly job
catches anything a webhook missed. The code is deployed with the normal
workflow. The two steps below are done once per environment (staging and
production each have their own), by a person, in the provider consoles.

Use `rmirror.io` for production and `staging.rmirror.io` for staging. Staging
needs its own Todoist app and its own Notion subscription, because each one has
its own URL.

## Todoist

The Todoist webhook needs no handshake. It is signed with the Todoist app's
client secret, which rMirror already uses for the Todoist connection
(`TODOIST_CLIENT_SECRET` in the server's `.env`).

1. Open the Todoist app console and select the app for this environment.
2. Set the webhook callback URL to `https://<host>/v1/webhooks/todoist`.
3. Enable the events "item:completed" and "item:uncompleted" and save.
4. Make sure `TODOIST_CLIENT_SECRET` is set on the server. Until it is, the
   route answers 503.

## Notion

Both admin routes below need an admin session (sign in as an admin first).

1. As an admin, call `GET /v1/admin/notion-webhook-setup-url`. It returns only
   the path and query (`/v1/webhooks/notion?setup=...`); the `setup` value is
   valid for 30 minutes. Put the API host in front of it: `https://rmirror.io`
   or `https://staging.rmirror.io`.
2. In Notion, create the webhook subscription with exactly that full URL and
   subscribe to page property updates.
3. Notion sends a verification token to the URL. Read it with
   `GET /v1/admin/notion-webhook-token`. If it answers 404, call it again a few
   times: production runs two processes and only one of them received the
   token. The answer also carries `refused_attempts`, the number of other handshake
   attempts that were refused (a second handshake with a different token is
   refused with 409).
   Anything above zero means someone else tried: start over with a new setup
   URL.
4. Paste the token into Notion to verify the subscription. Only a token Notion
   accepted goes into the server's `.env` as
   `NOTION_WEBHOOK_VERIFICATION_TOKEN`. Then restart the backend. Until it is
   set, `POST /v1/webhooks/notion` answers 503.

Never put the token in a ticket, a chat or a commit.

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
Look for "Todo reconcile" lines in the backend log.
