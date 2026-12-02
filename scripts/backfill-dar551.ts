// DAR-551 one-time pass: queue item handoffs that never reached the orchestrator's T3 thread (DAR-470, bb96163, dropped the
// feedback-outbox delivery). It only marks open tasks; the restarted server's T3 sweep sends them. Never posts to Slack or T3.
//
//   bun --env-file=.env scripts/backfill-dar551.ts                                # dry run: list eligible tasks
//   bun --env-file=.env scripts/backfill-dar551.ts --apply --backup <archive>     # mark them for the sweep
import { existsSync } from 'node:fs';
import { initDb, Projects, Tasks } from '../packages/core/src';
import { newHandoff } from '../apps/server/src/handoff-delivery';

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const backup = args[args.indexOf('--backup') + 1];
if (apply && (!backup || backup.startsWith('--') || !existsSync(backup))) { console.error('--apply needs --backup <existing mongodump archive>'); process.exit(1); }
await initDb();

const SINCE = new Date('2026-11-30T16:29:40Z'); // bb96163 (DAR-470): handoffs became tasks with no T3 delivery
const filter = {
  origin: /^inbox-item:[a-f0-9]{32}$/, status: { $nin: ['done', 'cancelled'] }, createdAt: { $gte: SINCE },
  $or: [{ handoff: { $exists: false } }, { handoff: null }],
};
const rows = await Tasks.find(filter as never).sort({ createdAt: 1 }).toArray();
const prefixes = new Map((await Projects.find({}, { projection: { prefix: 1 } }).toArray()).map(p => [p._id!.toHexString(), p.prefix]));
for (const t of rows) console.log(`${apply ? 'queue' : 'would queue'} ${t.shortId} [${t.status}] ${prefixes.get(t.projectId.toHexString())} created ${t.createdAt.toISOString()} ${t.origin}`);
let queued = 0;
if (apply) {
  for (const t of rows) {
    const r = await Tasks.updateOne({ _id: t._id, $or: [{ handoff: { $exists: false } }, { handoff: null }] } as never, { $set: { handoff: newHandoff() } });
    queued += r.modifiedCount;
  }
}
console.log(JSON.stringify({ mode: apply ? 'apply' : 'dry-run', eligible: rows.length, queued }, null, 2));
process.exit(0);
