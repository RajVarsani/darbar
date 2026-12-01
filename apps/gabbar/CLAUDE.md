# @darbar/gabbar

Gabbar receives Slack messages through Socket Mode. The bot handles Slack identity, thread
history and attachment downloads. The agent reads board and task context, records the current
request on Raj's Desk silently.

| File | Role |
|---|---|
| `src/bot.ts` | Slack transport, verified sender identity, attachment handling and the working reaction. |
| `src/agent.ts` | Persona, owner memory, read tools and the `record_item` intake tool. |
| `src/lookups.ts` | Thread mapping, sender lookup and recognition of replies to Gabbar's posts. |
| `src/media.ts` | Images and sampled recording frames for evidence. Unreadable files are identified explicitly. |

`record_item` sends source text, sender, channel, thread and attachments from the verified
Slack event. The same Slack message can be retried safely. Desk triage decides routing
when it sees the message and verifies Raj's participation.

Intake is silent: no text receipt, no confirmation reaction, no local link in Slack. The eyes
reaction shows while Gabbar works and is removed once the item is recorded, new or joined.
Raj copies resolution drafts from the Desk and sends them in Slack.

Needs `SLACK_BOT_TOKEN`, `SLACK_APP_TOKEN` and `ANTHROPIC_API_KEY`. Set `GABBAR_MODEL` to
override the model.
