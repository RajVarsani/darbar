# @darbar/gabbar

Gabbar receives Slack messages through Socket Mode. The bot handles Slack identity, thread
history and attachment downloads. The agent reads board and task context, records the current
request on Raj's Desk silently.

| File | Role |
|---|---|
| `src/bot.ts` | Slack transport, verified sender identity, attachment handling and the DM thinking status. |
| `src/agent.ts` | Persona, owner memory, read tools and the `record_item` intake tool. |
| `src/lookups.ts` | Thread mapping, sender lookup and recognition of replies to Gabbar's posts. |
| `src/edits.ts` | DAR-538: forwards `message_changed` / `message_deleted` (thread_broadcast edits included) to `POST /api/inbox/gabbar/edit`; unfurl-only changes are dropped. Never writes to Slack. |
| `src/media.ts` | Images and sampled recording frames for evidence. Unreadable files are identified explicitly. |

`record_item` sends source text, sender, channel, thread and attachments from the verified
Slack event. The same Slack message can be retried safely. Desk triage decides routing
when it sees the message and verifies Raj's participation.

Intake is silent: no text receipt, no local link in Slack, and Gabbar never adds or removes a
reaction. The only progress signal is the DM assistant thinking status.
Raj copies resolution drafts from the Desk and sends them in Slack.

Needs `SLACK_BOT_TOKEN`, `SLACK_APP_TOKEN` and `ANTHROPIC_API_KEY`. Set `GABBAR_MODEL` to
override the model.
