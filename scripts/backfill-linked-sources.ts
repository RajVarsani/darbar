// DAR-506: link every GitHub PR and Linear issue mentioned in an open item's threads as a source,
// then (apply only) refresh their state and signal items whose PRs are all merged or closed (DAR-534 decides).
//
//   bun --env-file=.env scripts/backfill-linked-sources.ts                     # dry run: counts only, writes nothing
//   bun --env-file=.env scripts/backfill-linked-sources.ts --apply --backup <mongodump archive>
// Never posts to Slack, GitHub or Linear. Idempotent.
import { existsSync } from 'node:fs';
import { config, InboxItems, SlackThreads, initDb } from '../packages/core/src';
import { withMentionSources } from '../apps/server/src/inbox-items';
import { refreshLinearSources, signalFinishedPrs } from '../apps/server/src/item-autoclose';
import { refreshPrSources } from '../apps/server/src/inbox-item-triage';
import { triageCycle } from '../apps/server/src/slack-triage';
import { graphqlLinearClient } from '../apps/server/src/linear';
import { setLinearClient } from '../apps/server/src/linear-sync';

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const backup = args[args.indexOf('--backup') + 1];
if (apply && (!backup || backup.startsWith('--') || !existsSync(backup))) {
  console.error('--apply needs --backup <existing mongodump archive>');
  process.exit(1);
}
await initDb();

const stats = { mode: apply ? 'apply' : 'dry-run', openItems: 0, itemsTouched: 0, githubAdded: 0, linearAdded: 0, sourcesBefore: 0, sourcesAfter: 0,
  skippedChanged: 0, prsRefreshed: 0, itemsSignalled: 0 };
const open = await InboxItems.find({ mergedInto: { $exists: false }, state: { $ne: 'done' } }).toArray();
stats.openItems = open.length;
for (const doc of open) {
  const convs = [...new Set(doc.sources.flatMap(s => s.kind === 'slack' ? [s.conversationId] : []))];
  const threads = new Map((await SlackThreads.find({ _id: { $in: convs } }, { projection: { messages: 1 } }).toArray()).map(t => [t._id, t.messages]));
  const { sources, added } = withMentionSources(doc, threads);
  stats.sourcesBefore += doc.sources.length;
  stats.sourcesAfter += sources.length;
  if (!added) continue;
  const fresh = sources.slice(doc.sources.length);
  stats.itemsTouched++;
  stats.githubAdded += fresh.filter(s => s.kind === 'github').length;
  stats.linearAdded += fresh.filter(s => s.kind === 'linear').length;
  console.log(`${apply ? 'link' : 'would link'} ${doc._id.slice(0, 8)} "${doc.title.replace(/\s+/g, ' ').slice(0, 40)}": ${fresh.map(s => s.kind === 'github' ? `${s.repo}#${s.prNumber}` : s.kind === 'linear' ? s.identifier : s.kind).join(', ')}`);
  if (apply) {
    const r = await InboxItems.updateOne({ _id: doc._id, sources: doc.sources }, { $set: { sources } });
    if (!r.matchedCount) stats.skippedChanged++;
  }
}
if (apply) {
  if (config.linearApiKey) setLinearClient(graphqlLinearClient(config.linearApiKey, { url: config.linearApiUrl }));
  const { budget } = triageCycle();
  budget.gh = 200;
  const before = budget.gh;
  await refreshPrSources(budget);
  stats.prsRefreshed = before - budget.gh;
  await refreshLinearSources();
  const signalled = await signalFinishedPrs();
  stats.itemsSignalled = signalled.length; // DAR-534: the triage cycle decides them
  for (const id of signalled) {
    const i = await InboxItems.findOne({ _id: id });
    console.log(`signalled ${id.slice(0, 8)} "${i?.title.slice(0, 50)}" (${i?.prSignaledFor?.join(', ')})`);
  }
}
console.log(JSON.stringify(stats, null, 2));
process.exit(0);
