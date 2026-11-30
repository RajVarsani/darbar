# @darbar/gabbar

Gabbar receives Slack messages through Socket Mode. The bot handles Slack identity, thread
history and attachment downloads. The agent reads board and task context, records the current
request in Raj's inbox and confirms receipt in the Slack thread.

| File | Role |
|---|---|
| `src/bot.ts` | Slack transport, verified sender identity, attachment handling and in-thread receipt. |
| `src/agent.ts` | Persona, owner memory, read tools and the `record_item` intake tool. |
| `src/lookups.ts` | Thread mapping, sender lookup and recognition of replies to Gabbar's posts. |
| `src/media.ts` | Images and sampled recording frames for evidence. Unreadable files are identified explicitly. |

`record_item` sends source text, sender, channel, thread and attachments from the verified
Slack event. The same Slack message can be retried safely. Slack inbox triage decides routing
when it sees the message and verifies Raj's participation.

The bot posts a fixed receipt with the local item link after a confirmed create or join.
Raj copies resolution drafts from the inbox and sends them in Slack.

Needs `SLACK_BOT_TOKEN`, `SLACK_APP_TOKEN` and `ANTHROPIC_API_KEY`. Set `GABBAR_MODEL` to
override the model.
