// DAR-534: re-decide items the old rules closed in the last 7 days (owner reaction, PRs merged) through the central decision.
//
//   bun --env-file=.env scripts/backfill-item-decisions.ts                                   # dry run: asks the model, lists proposals, writes nothing
//   bun --env-file=.env scripts/backfill-item-decisions.ts --apply <proposals.json> --backup <mongodump archive>
//   bun --env-file=.env scripts/backfill-item-decisions.ts --recheck <id,id>   # dry run only: re-decide items as if still closed, with the rails' verdict
// The dry run saves its proposals next to the backup dir; --apply applies exactly those through applyDecision (rails included).
// Manual Desk closes (closedAtTs set) are never touched. Never posts to Slack, GitHub or Linear.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { InboxItems, initDb } from '../packages/core/src';
import type { InboxItemDoc } from '../packages/core/src';
import { triageCycle } from '../apps/server/src/slack-triage';
import { applyDecision, decidePending } from '../apps/server/src/item-decide';
import type { DecideProposal } from '../apps/server/src/item-decide';
import { writeInbox } from '../apps/server/src/inbox-items';

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const file = apply ? args[args.indexOf('--apply') + 1] : undefined;
const backup = args[args.indexOf('--backup') + 1];
if (apply && (!file || !existsSync(file) || !backup || backup.startsWith('--') || !existsSync(backup))) {
  console.error('--apply needs <proposals.json> from a dry run and --backup <existing mongodump archive>');
  process.exit(1);
}
await initDb();
const ruleClosed = {
  mergedInto: { $exists: false }, state: 'done' as const, closedAtTs: null, closedAt: { $gte: new Date(Date.now() - 7 * 864e5) },
  $or: [{ closedBy: 'merge' as const }, { why: 'You closed it with a reaction' }],
};

const recheckAt = args.indexOf('--recheck');
if (recheckAt !== -1) {
  const prefixes = (args[recheckAt + 1] ?? '').split(',').filter(Boolean);
  const all = await InboxItems.find({ mergedInto: { $exists: false } }, { projection: { _id: 1 } }).toArray();
  const ids = all.map(i => i._id).filter(id => prefixes.some(p => id.startsWith(p)));
  const { countedModel, budget } = triageCycle();
  budget.model = 20;
  const { stats, proposals } = await decidePending(countedModel, {
    write: false, ids, calls: 20, simulate: { state: 'done', nextOwner: 'none' },
    recheck: () => 'This item was closed by an old automatic rule. Decide again from the thread whether anything is still owed.',
  });
  for (const p of proposals) {
    const opens = p.action !== 'done' && p.action !== 'keep';
    console.log(`${!opens ? 'stays closed' : p.refused ? 'REFUSED reopen' : 'REOPEN'} ${p.id.slice(0, 8)} "${p.title.slice(0, 40)}" -> ${p.action}; owedAsk: ${JSON.stringify(p.owedAsk)}; reason: ${p.reason}${p.refused ? '; rail: ' + p.refused : ''}`);
  }
  console.log(JSON.stringify({ mode: 'recheck-dry-run', ids: ids.length, ...stats }, null, 2));
  process.exit(0);
}

if (!apply) {
  const items = await InboxItems.find(ruleClosed).toArray();
  const { countedModel, budget } = triageCycle();
  budget.model = 20;
  const { stats, proposals } = await decidePending(countedModel, {
    write: false, ids: items.map(i => i._id), calls: 20,
    recheck: (i: InboxItemDoc) => `This item was closed by an old automatic rule ("${i.why}"). Decide again from the thread whether anything is still owed.`,
  });
  const reopens = proposals.filter(p => p.action !== 'done' && p.action !== 'keep' && !p.refused);
  for (const p of proposals) console.log(`${p.action !== 'done' && p.action !== 'keep' ? 'REOPEN' : 'stays '} ${p.id.slice(0, 8)} "${p.title.slice(0, 40)}" -> ${p.action}${p.openAsk ? ' (open ask)' : ''}: ${p.reason}`);
  mkdirSync('data/backfills', { recursive: true });
  const out = `data/backfills/dar-534-proposals-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
  writeFileSync(out, JSON.stringify(reopens, null, 2));
  console.log(JSON.stringify({ mode: 'dry-run', ruleClosed: items.length, ...stats, proposedReopens: reopens.length, proposals: out }, null, 2));
} else {
  const reopens = JSON.parse(readFileSync(file!, 'utf8')) as DecideProposal[];
  let applied = 0, refused = 0, skipped = 0;
  for (const p of reopens) {
    const still = await InboxItems.findOne({ _id: p.id, ...ruleClosed });
    if (!still) { skipped++; console.log(`skip ${p.id.slice(0, 8)}: no longer rule-closed`); continue; }
    const res = await writeInbox(() => applyDecision(p.id, { action: p.action, reason: p.reason, nextOwner: p.nextOwner, openAsk: p.openAsk }, 'decide',
      { signals: ['recheck: DAR-534 backfill of an old rule close'] }));
    if (res.applied) applied++; else refused++;
    console.log(`${res.applied ? 'reopened' : 'refused '} ${p.id.slice(0, 8)} -> ${res.to}${res.refused ? ': ' + res.refused : ''}`);
  }
  console.log(JSON.stringify({ mode: 'apply', proposals: reopens.length, applied, refused, skipped }, null, 2));
}
process.exit(0);
