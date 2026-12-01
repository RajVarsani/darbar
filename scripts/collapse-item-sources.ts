// DAR-493: collapse each Desk item's sources to one per thread and remove stored Gabbar receipts.
//
//   bun --env-file=.env scripts/collapse-item-sources.ts                      # dry run, prints counts, writes nothing
//   bun --env-file=.env scripts/collapse-item-sources.ts --apply --backup <mongodump archive>
//
// Take the backup first: docker exec darbar-mongo mongodump --db=mission_control --collection=inbox_items
//   --archive=/tmp/b.gz --gzip && docker cp darbar-mongo:/tmp/b.gz data/backups/inbox_items-<stamp>.gz
// Idempotent: a second run touches nothing. A row changed by the server mid-run is skipped and reported; rerun.
import { existsSync } from 'node:fs';
import { InboxItems, SlackThreads, initDb } from '../packages/core/src';
import type { InboxItemDoc, InboxItemSource } from '../packages/core/src';
import { collapseItemSources, isGabbarReceipt } from '../apps/server/src/item-sources';

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const backup = args[args.indexOf('--backup') + 1];
if (apply && (!backup || backup.startsWith('--') || !existsSync(backup))) {
  console.error('--apply needs --backup <existing mongodump archive>');
  process.exit(1);
}

await initDb();

const stats = {
  mode: apply ? 'apply' : 'dry-run', itemsScanned: 0, itemsTouched: 0, itemsCollapsed: 0,
  sourcesBefore: 0, sourcesAfter: 0, receiptMessagesRemoved: 0, emptySourcesDropped: 0,
  replyDraftsRemapped: 0, lastActivityAdjusted: 0, skippedChanged: 0, maxSourcesBefore: 0, maxSourcesAfter: 0,
};

const newer = (a: string, b: string) => Number(a) >= Number(b) ? a : b;
const slackTo = (sources: InboxItemSource[]) => sources.flatMap(s => s.kind === 'slack' ? [s.toTs] : []);

for await (const doc of InboxItems.find({})) {
  stats.itemsScanned++;
  stats.sourcesBefore += doc.sources.length;
  stats.maxSourcesBefore = Math.max(stats.maxSourcesBefore, doc.sources.length);
  if (!doc.sources.length) continue;

  const convs = [...new Set(doc.sources.flatMap(s => s.kind === 'slack' ? [s.conversationId] : []))];
  const receiptTs = new Map<string, Set<string>>();
  for (const t of await SlackThreads.find({ _id: { $in: convs } }, { projection: { messages: 1 } }).toArray()) {
    receiptTs.set(t._id, new Set(t.messages.filter(isGabbarReceipt).map(m => m.ts)));
  }

  const res = collapseItemSources(doc.sources, receiptTs);
  stats.sourcesAfter += res.sources.length;
  stats.maxSourcesAfter = Math.max(stats.maxSourcesAfter, res.sources.length);

  const set: Partial<InboxItemDoc> = {};
  if (JSON.stringify(res.sources) !== JSON.stringify(doc.sources)) set.sources = res.sources;
  if (doc.replyDraft) {
    const mapped = res.idMap.get(doc.replyDraft.sourceId);
    if (mapped && mapped !== doc.replyDraft.sourceId) { set.replyDraft = { ...doc.replyDraft, sourceId: mapped }; stats.replyDraftsRemapped++; }
  }
  if (doc.move?.sourceId) {
    const mapped = res.idMap.get(doc.move.sourceId);
    if (mapped && mapped !== doc.move.sourceId) set.move = { ...doc.move, sourceId: mapped };
  }
  // a removed receipt must not keep an item looking recently active
  const removedTs = new Set([...res.receiptTs].map(k => k.split(':')[1]!));
  if (removedTs.has(doc.lastActivityTs)) {
    const to = slackTo(res.sources);
    if (to.length) {
      const last = to.reduce(newer);
      if (last !== doc.lastActivityTs) { set.lastActivityTs = last; stats.lastActivityAdjusted++; }
    }
  }
  if (!Object.keys(set).length) continue;

  stats.itemsTouched++;
  stats.receiptMessagesRemoved += res.receiptsRemoved;
  stats.emptySourcesDropped += res.emptySourcesDropped;
  if (res.sources.length < doc.sources.length) stats.itemsCollapsed++;
  if (apply) {
    const r = await InboxItems.updateOne({ _id: doc._id, sources: doc.sources, lastActivityTs: doc.lastActivityTs }, { $set: set });
    if (!r.matchedCount) stats.skippedChanged++;
  }
}

console.log(JSON.stringify(stats, null, 2));
process.exit(0);
