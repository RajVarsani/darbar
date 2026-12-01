// DAR-540 one-time passes. Every write needs --backup <mongodump archive>; the default is a dry run. Never posts to Slack, GitHub or Linear.
//
//   bun --env-file=.env scripts/backfill-dar540.ts recheck                          # dry run: decide every open matter and every matter closed in 3 days;
//                                                                                   #   writes data/backfills/dar-540-recheck-<stamp>.json (doneWhen + proposed actions)
//   bun --env-file=.env scripts/backfill-dar540.ts done-when <recheck.json> [--apply --backup <a>]   # store the proposed doneWhen/raisedBy on open matters (no state change)
//   bun --env-file=.env scripts/backfill-dar540.ts relabel-sweep [--apply --backup <a>]             # the 30 Nov 13:17 bulk "owner" closes were not clicks: closedBy system
//   bun --env-file=.env scripts/backfill-dar540.ts outgoing [--create <conversationId> <ts> --apply --backup <a>]  # Raj's outgoing asks (3 days) no matter holds
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { config, InboxItems, SlackThreads, initDb } from '../packages/core/src';
import type { InboxItemDoc } from '../packages/core/src';
import { triageCycle, prLinks } from '../apps/server/src/slack-triage';
import { decidePending, signalItem } from '../apps/server/src/item-decide';
import type { DecideProposal } from '../apps/server/src/item-decide';
import { itemKey, slackSource, syncMentionSources, writeInbox } from '../apps/server/src/inbox-items';

const [mode, ...args] = process.argv.slice(2);
const apply = args.includes('--apply');
const backup = args[args.indexOf('--backup') + 1];
if (apply && (!backup || backup.startsWith('--') || !existsSync(backup))) { console.error('--apply needs --backup <existing mongodump archive>'); process.exit(1); }
await initDb();
const active = { mergedInto: { $exists: false } } as const;
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const SWEEP = { closedBy: 'owner' as const, state: 'done' as const, closedAt: { $gte: new Date('2026-11-30T13:17:00Z'), $lt: new Date('2026-11-30T13:18:00Z') } };

async function decideAll(ids: string[], simulate?: Partial<InboxItemDoc>) {
  const out: DecideProposal[] = [];
  const usage = { calls: 0, inputTokens: 0, outputTokens: 0 };
  for (let at = 0; at < ids.length; at += 8) {
    const { countedModel, budget } = triageCycle();
    budget.model = 8;
    const metered = async (req: Parameters<typeof countedModel>[0]) => {
      const r = await countedModel(req);
      usage.calls++; usage.inputTokens += (r as { inputTokens?: number }).inputTokens ?? 0; usage.outputTokens += (r as { outputTokens?: number }).outputTokens ?? 0;
      return r;
    };
    const { proposals } = await decidePending(metered, { write: false, ids: ids.slice(at, at + 8), calls: 8, ...(simulate ? { simulate } : {}),
      recheck: () => 'Re-check (DAR-540): judge this matter against its doneWhen with the delivery context; write a doneWhen if it has none.' });
    out.push(...proposals);
  }
  return { proposals: out, usage };
}

if (mode === 'recheck') {
  const open = await InboxItems.find({ ...active, state: { $ne: 'done' } }, { projection: { _id: 1 } }).toArray();
  const closed = await InboxItems.find({ ...active, state: 'done', closedAt: { $gte: new Date(Date.now() - 3 * 864e5) } }, { projection: { _id: 1, closedBy: 1, closedAt: 1 } }).toArray();
  const sweep = new Set((await InboxItems.find({ ...active, ...SWEEP }, { projection: { _id: 1 } }).toArray()).map(i => i._id));
  const a = await decideAll(open.map(i => i._id));
  // the bulk sweep is judged as it will be after relabel-sweep (closedBy system); the rest as they are
  const b = await decideAll(closed.filter(i => !sweep.has(i._id)).map(i => i._id));
  const c = await decideAll([...sweep], { closedBy: 'system' });
  const all = [...a.proposals, ...b.proposals, ...c.proposals];
  mkdirSync('data/backfills', { recursive: true });
  const file = `data/backfills/dar-540-recheck-${stamp}.json`;
  writeFileSync(file, JSON.stringify(all, null, 2));
  const changes = all.filter(p => p.action !== 'keep' && !(p.from === 'done' && p.action === 'done') && p.action !== p.from);
  for (const p of changes) console.log(`${p.refused ? 'REFUSED ' : ''}${p.from} -> ${p.action}  ${p.id.slice(0, 8)} "${p.title.slice(0, 50)}"${sweep.has(p.id) ? ' [sweep]' : ''} | done when: ${p.doneWhen} | ${p.doneWhenCheck.slice(0, 160)}${p.refused ? ' | rail: ' + p.refused : ''}`);
  const usage = [a, b, c].reduce((s, x) => ({ calls: s.calls + x.usage.calls, inputTokens: s.inputTokens + x.usage.inputTokens, outputTokens: s.outputTokens + x.usage.outputTokens }), { calls: 0, inputTokens: 0, outputTokens: 0 });
  console.log(JSON.stringify({ mode: 'recheck-dry-run', open: open.length, closed3d: closed.length, sweep: sweep.size, decided: all.length, doneWhenProposed: all.filter(p => p.doneWhen).length,
    proposedChanges: changes.length, refusedByRails: changes.filter(p => p.refused).length, ...usage, perDecision: { input: Math.round(usage.inputTokens / Math.max(1, usage.calls)), output: Math.round(usage.outputTokens / Math.max(1, usage.calls)) }, file }, null, 2));
} else if (mode === 'done-when') {
  const file = args[0];
  if (!file || !existsSync(file)) { console.error('done-when needs the recheck json'); process.exit(1); }
  const proposals = JSON.parse(readFileSync(file, 'utf8')) as DecideProposal[];
  let would = 0, wrote = 0;
  for (const p of proposals) {
    if (!p.doneWhen) continue;
    const doc = await InboxItems.findOne({ _id: p.id, ...active, state: { $ne: 'done' }, doneWhen: { $exists: false } });
    if (!doc) continue;
    would++;
    console.log(`${apply ? 'write' : 'would write'} ${p.id.slice(0, 8)} "${p.title.slice(0, 40)}": ${p.doneWhen}${p.raisedBy ? ` (raised by ${p.raisedBy})` : ''}`);
    if (apply) {
      await writeInbox(() => InboxItems.updateOne({ _id: p.id, doneWhen: { $exists: false } }, { $set: { doneWhen: p.doneWhen!, doneWhenBy: 'ai', doneWhenAt: new Date(), ...(p.raisedBy && !doc.raisedBy ? { raisedBy: p.raisedBy } : {}) } }));
      wrote++;
    }
  }
  console.log(JSON.stringify({ mode: apply ? 'apply' : 'dry-run', openWithoutDoneWhen: would, written: wrote }, null, 2));
} else if (mode === 'relabel-sweep') {
  const items = await InboxItems.find({ ...active, ...SWEEP }, { projection: { title: 1, topic: 1 } }).toArray();
  for (const i of items) console.log(`${apply ? 'relabel' : 'would relabel'} ${i._id.slice(0, 8)} "${(i.topic || i.title).slice(0, 50)}"`);
  if (apply) await writeInbox(() => InboxItems.updateMany({ ...active, ...SWEEP }, { $set: { closedBy: 'system', closedAtTs: null, why: 'Closed by a bulk sweep on 30 Nov, not your click' } }));
  console.log(JSON.stringify({ mode: apply ? 'apply' : 'dry-run', sweepCloses: items.length }, null, 2));
} else if (mode === 'outgoing') {
  const since = (Date.now() / 1000 - 3 * 86400).toFixed(6);
  const createAt = args.indexOf('--create');
  const want = createAt === -1 ? null : { conv: args[createAt + 1]!, ts: args[createAt + 2]! };
  const threads = await SlackThreads.find({ lastTs: { $gte: since } }).toArray();
  const found: { conv: string; ts: string; name: string; text: string }[] = [];
  for (const t of threads) {
    const holders = await InboxItems.find({ ...active, 'sources.conversationId': t._id }, { projection: { sources: 1 } }).toArray();
    const held = new Set(holders.flatMap(h => h.sources.flatMap(s => s.kind === 'slack' && s.conversationId === t._id ? s.messageTs ?? [] : [])));
    for (const m of t.messages) {
      if (Number(m.ts) < Number(since) || held.has(m.ts) || !(m.via === 'raj' || m.user === config.gabbarOwnerId)) continue;
      const text = m.text.replace(/<@[A-Z0-9]+>/g, '').trim();
      if (!(prLinks([text]).length || /linear\.app\/[^/\s]+\/issue\//i.test(text) || /\?|\b(?:please|pls|can you|could you|review|take a look)\b/i.test(text))) continue;
      found.push({ conv: t._id, ts: m.ts, name: t.channelName, text: text.slice(0, 140) });
    }
  }
  for (const f of found) console.log(`${f.conv} ts=${f.ts} (${f.name}): ${f.text}`);
  if (want) {
    const t = threads.find(x => x._id === want.conv) ?? await SlackThreads.findOne({ _id: want.conv });
    const m = t?.messages.find(x => x.ts === want.ts);
    if (!t || !m) { console.error('message not found'); process.exit(1); }
    const source = slackSource(t, [m]);
    const id = itemKey('slack', source.id);
    const pr = prLinks([m.text])[0];
    const title = pr ? `${pr.split('/').pop()} review` : 'Your ask to ' + t.channelName;
    console.log(`${apply ? 'create' : 'would create'} ${id.slice(0, 8)} "${title}" waiting on ${t.channelName} from ${want.conv} ts=${want.ts}`);
    if (apply) {
      await writeInbox(async () => {
        const doc: InboxItemDoc = { _id: id, title, summary: `You shared ${pr ?? 'an ask'} with ${t.channelName}`, state: 'waiting', why: `Waiting on ${t.channelName}`,
          project: null, taskRef: null, sources: [source], lastActivityTs: m.ts, closedAt: null, closedBy: null };
        const r = await InboxItems.updateOne({ _id: id }, { $setOnInsert: doc }, { upsert: true });
        await syncMentionSources(id);
        if (r.upsertedCount) await signalItem(id, 'event', `New matter opened (DAR-540 backfill): your outgoing ask to ${t.channelName}`);
      });
    }
  }
  console.log(JSON.stringify({ mode: apply ? 'apply' : 'dry-run', outgoingAsksWithoutMatter: found.length }, null, 2));
} else {
  console.error('mode: recheck | done-when | relabel-sweep | outgoing');
  process.exit(1);
}
process.exit(0);
