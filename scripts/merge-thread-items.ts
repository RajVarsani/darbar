// DAR-497: merge Desk items that share one Slack thread into the oldest item.
//
//   bun --env-file=.env scripts/merge-thread-items.ts                       # dry run, prints the plan and counts
//   bun --env-file=.env scripts/merge-thread-items.ts --apply --backup <mongodump archive>
//   --pair <keepId>,<mergeId>   also merge two named items (e.g. a DM pair Raj confirmed); repeatable
//
// A DM stream (conversationId ending :dm) holds separate obligations, so it is never merged automatically.
// Uses the server's own merge (moveInboxItem): sources collapse per thread, the loser keeps `mergedInto`
// so its id still resolves, task and reply-draft rules are the ones Raj's merge button follows. Idempotent.
import { existsSync } from 'node:fs';
import { InboxItems, initDb } from '../packages/core/src';
import type { InboxItemDoc } from '../packages/core/src';
import { moveInboxItem } from '../apps/server/src/inbox-items';

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const backup = args[args.indexOf('--backup') + 1];
const pairs = args.flatMap((a, i) => a === '--pair' ? [args[i + 1]!.split(',')] : []);
if (apply && (!backup || backup.startsWith('--') || !existsSync(backup))) {
  console.error('--apply needs --backup <existing mongodump archive>');
  process.exit(1);
}
await initDb();

const items = await InboxItems.find({ mergedInto: { $exists: false } }).toArray();
const byId = new Map(items.map(i => [i._id, i]));
const parent = new Map<string, string>();
const find = (x: string): string => { const p = parent.get(x); return p === undefined || p === x ? x : find(p); };
const union = (a: string, b: string) => { parent.set(find(a), find(b)); };
const byThread = new Map<string, string[]>();
for (const i of items) for (const c of new Set(i.sources.flatMap(s => s.kind === 'slack' && !s.conversationId.endsWith(':dm') ? [s.conversationId] : []))) {
  byThread.set(c, [...(byThread.get(c) ?? []), i._id]);
}
for (const ids of byThread.values()) for (const id of ids.slice(1)) union(ids[0]!, id);
for (const [keep, drop] of pairs) {
  const a = items.find(i => i._id === keep || i._id.startsWith(keep!)), b = items.find(i => i._id === drop || i._id.startsWith(drop!));
  if (a && b && a !== b) { union(a._id, b._id) }
}
const groups = new Map<string, InboxItemDoc[]>();
for (const i of items) groups.set(find(i._id), [...(groups.get(find(i._id)) ?? []), i]);
const earliest = (i: InboxItemDoc) => Math.min(...i.sources.flatMap(s => s.kind === 'slack' ? [Number(s.fromTs)] : [Infinity]));
const sourceCount = (i: InboxItemDoc) => i.sources.length;
const messageCount = (i: InboxItemDoc) => i.sources.reduce((n, s) => n + (s.kind === 'slack' ? s.messageTs?.length ?? 0 : 0), 0);

const stats = { mode: apply ? 'apply' : 'dry-run', activeItemsBefore: items.length, threadsOwnedByMoreThanOneItem: [...byThread.values()].filter(v => v.length > 1).length,
  groups: 0, itemsMerged: 0, rejected: 0, sourcesBefore: 0, sourcesAfter: 0, messagesBefore: 0, messagesAfter: 0 };
for (const members of groups.values()) {
  if (members.length < 2) continue;
  const named = pairs.find(p => members.some(m => m._id.startsWith(p[0]!)));
  const keep = named ? members.find(m => m._id.startsWith(named[0]!))! : members.sort((a, b) => earliest(a) - earliest(b) || a._id.localeCompare(b._id))[0]!;
  stats.groups++;
  for (const from of members.filter(m => m !== keep)) {
    stats.sourcesBefore += sourceCount(from);
    stats.messagesBefore += messageCount(from);
    console.log(`${apply ? 'merge' : 'would merge'} ${from._id.slice(0, 8)} (${from.state}, ${sourceCount(from)} src, ${messageCount(from)} msgs, draft ${!!from.replyDraft}, task ${from.taskRef}) -> ${keep._id.slice(0, 8)} (${keep.state}, ${sourceCount(keep)} src, ${messageCount(keep)} msgs, task ${keep.taskRef})  "${from.title.slice(0, 40)}"`);
    if (!apply) { stats.itemsMerged++; continue; }
    const res = await moveInboxItem(from._id, 'merge', keep._id);
    if (res.status === 200) stats.itemsMerged++; else { stats.rejected++; console.log('  rejected:', res.status, 'error' in res ? res.error : ''); }
  }
  stats.sourcesBefore += sourceCount(keep);
  stats.messagesBefore += messageCount(keep);
  if (apply) {
    const after = await InboxItems.findOne({ _id: keep._id });
    stats.sourcesAfter += after ? sourceCount(after) : 0;
    stats.messagesAfter += after ? messageCount(after) : 0;
  }
}
console.log(JSON.stringify(stats, null, 2));
process.exit(0);
