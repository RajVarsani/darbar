// DAR-503: give every open Desk item a short title (same prompt the triage cycle uses).
//
//   bun --env-file=.env scripts/backfill-item-titles.ts                      # dry run: calls the model, prints proposals, writes nothing
//   bun --env-file=.env scripts/backfill-item-titles.ts --apply --backup <mongodump archive>
// Only `title` and `titled` change; `why`, `summary` and everything else stay. Idempotent: titled items are skipped.
import { existsSync } from 'node:fs';
import { InboxItems, initDb } from '../packages/core/src';
import { triageCycle } from '../apps/server/src/slack-triage';
import { titleOpenItems } from '../apps/server/src/item-titles';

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
const { stats, proposals } = await titleOpenItems(countedModel, { write: apply });
for (const p of proposals) console.log(`${p.id.slice(0, 8)}  ${JSON.stringify(p.was.replace(/\s+/g, ' ').slice(0, 60))}  ->  ${JSON.stringify(p.title)}`);
console.log(JSON.stringify({ mode: apply ? 'apply' : 'dry-run', openItems: open, ...stats, over60: proposals.filter(p => p.title.length > 60).length }, null, 2));
process.exit(0);
