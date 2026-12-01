// DAR-521: write a topic, living summary and nextOwner on every open Desk item (the triage cycle's own prompt).
//
//   bun --env-file=.env scripts/backfill-item-summaries.ts                      # dry run: calls the model, prints proposals, writes nothing
//   bun --env-file=.env scripts/backfill-item-summaries.ts --apply --backup <mongodump archive>
// Only topic, aiSummary, nextOwner, aiBasis and aiAt change; title, why and the ask summary stay. Idempotent: unchanged items are skipped.
import { existsSync } from 'node:fs';
import { InboxItems, initDb } from '../packages/core/src';
import { triageCycle } from '../apps/server/src/slack-triage';
import { closeOwnerSweep, summarizeOpenItems } from '../apps/server/src/item-summaries';

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const backup = args[args.indexOf('--backup') + 1];
if (apply && (!backup || backup.startsWith('--') || !existsSync(backup))) {
  console.error('--apply needs --backup <existing mongodump archive>');
  process.exit(1);
}
await initDb();
const open = await InboxItems.countDocuments({ mergedInto: { $exists: false }, state: { $ne: 'done' } });
const { countedModel, budget } = triageCycle();
budget.model = 50;
const { stats, proposals } = await summarizeOpenItems(countedModel, { write: apply, force: true });
for (const p of proposals) console.log(`${p.id.slice(0, 8)}  [${p.nextOwner}]  ${p.topic}  |  ${p.summary}`);
const { written, ...rest } = stats;
const closedOwners = await closeOwnerSweep({ write: apply });
console.log(JSON.stringify({ mode: apply ? 'apply' : 'dry-run', openItems: open, ...rest, [apply ? 'written' : 'wouldWrite']: written, [apply ? 'closedItemsSetToNone' : 'closedItemsWouldSetToNone']: closedOwners }, null, 2));
process.exit(0);
