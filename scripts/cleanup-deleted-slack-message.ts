// DAR-538: remove a message Raj deleted in Slack before edits and deletes were synced (the stale "helo").
//
//   bun --env-file=.env scripts/cleanup-deleted-slack-message.ts --text helo                  # dry run: finds Raj's stored messages with that exact text, checks Slack
//   bun --env-file=.env scripts/cleanup-deleted-slack-message.ts --text helo --apply --backup <mongodump archive>
// Only messages Slack confirms are gone (conversations.replies / history, read-only) are removed, through the same applySlackEdit the
// live path uses. Never writes to Slack.
import { existsSync } from 'node:fs';
import { config, InboxItems, SlackThreads, initDb } from '../packages/core/src';
import { applySlackEdit } from '../apps/server/src/slack-edits';

const args = process.argv.slice(2);
const text = args[args.indexOf('--text') + 1];
const apply = args.includes('--apply');
const backup = args[args.indexOf('--backup') + 1];
if (!text || text.startsWith('--')) { console.error('--text <exact message text> is required'); process.exit(1); }
if (apply && (!backup || backup.startsWith('--') || !existsSync(backup))) { console.error('--apply needs --backup <existing mongodump archive>'); process.exit(1); }
const owner = config.gabbarOwnerId;
if (!owner || !config.slackUserToken) { console.error('GABBAR_OWNER_ID and SLACK_USER_TOKEN are required'); process.exit(1); }
await initDb();

const exact = new RegExp('^' + text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$', 'i');
const threads = await SlackThreads.find({ messages: { $elemMatch: { text: exact, user: owner } } }).toArray();
const items = await InboxItems.find({ mergedInto: { $exists: false }, $or: [
  { sources: { $elemMatch: { sourceMessages: { $elemMatch: { text: exact, user: owner } } } } }, { 'sources.gabbarMessage.text': exact },
] }).toArray();
const found = new Map<string, { channel: string; threadTs: string | null; dm: boolean }>();
for (const t of threads) for (const m of t.messages) if (exact.test(m.text) && m.user === owner) found.set(`${t.channel}:${m.ts}`, { channel: t.channel, threadTs: t.threadTs, dm: !t.threadTs });
for (const i of items) for (const s of i.sources) {
  if (s.kind !== 'slack') continue;
  for (const m of [...(s.sourceMessages ?? []), ...(s.gabbarMessage ? [s.gabbarMessage] : [])]) {
    if (exact.test(m.text) && m.user === owner && !found.has(`${s.channel}:${m.ts}`)) found.set(`${s.channel}:${m.ts}`, { channel: s.channel, threadTs: s.threadTs, dm: s.conversationId.endsWith(':dm') });
  }
}

async function stillInSlack(channel: string, ts: string, threadTs: string | null) {
  const method = threadTs ? 'conversations.replies' : 'conversations.history';
  const q = new URLSearchParams({ channel, ...(threadTs ? { ts: threadTs } : {}), oldest: ts, latest: ts, inclusive: 'true', limit: '5' });
  const j = await (await fetch(`${config.slackApiBase}/${method}?${q}`, { headers: { authorization: `Bearer ${config.slackUserToken}` } })).json() as { ok: boolean; error?: string; messages?: { ts: string }[] };
  if (!j.ok) throw new Error(`${method}: ${j.error}`);
  return (j.messages ?? []).some(m => m.ts === ts);
}

let removable = 0, kept = 0, changedThreads = 0, changedItems = 0;
for (const [key, where] of found) {
  const ts = key.slice(key.indexOf(':') + 1);
  const present = await stillInSlack(where.channel, ts, where.threadTs);
  const holders = items.filter(i => i.sources.some(s => s.kind === 'slack' && s.channel === where.channel && (s.messageTs?.includes(ts) || s.gabbarMessage?.ts === ts)));
  console.log(`${present ? 'KEEP (still in Slack)' : apply ? 'remove' : 'would remove'} ${where.channel} ts=${ts} thread=${where.threadTs ?? 'dm'} items=${holders.map(h => h._id.slice(0, 8)).join(',') || '-'}`);
  if (present) { kept++; continue; }
  removable++;
  if (apply) {
    const r = await applySlackEdit({ channel: where.channel, ts, threadTs: where.threadTs, dm: where.dm, deleted: true });
    changedThreads += r.threads; changedItems += r.items;
  }
}
console.log(JSON.stringify({ mode: apply ? 'apply' : 'dry-run', text, found: found.size, removable, keptBecauseStillInSlack: kept, ...(apply ? { changedThreads, changedItems } : {}) }, null, 2));
process.exit(0);
