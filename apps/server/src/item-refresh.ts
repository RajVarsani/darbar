import { config, InboxItems } from '@darbar/core';
import { writeInbox } from './inbox-items';
import { decidePending, signalItem } from './item-decide';
import { summarizeOpenItems } from './item-summaries';
import { triageCycle } from './slack-triage';
import { emitOnly } from './sse';

// DAR-530: a merge, split, move or copy rewrites the touched matters' topic, summary and nextOwner (DAR-521) and re-decides their
// state (DAR-534) at once, bypassing both debounces. The Desk stream gets {kind: 'item.summary', phase: 'started' | 'finished', itemId}
// per matter on its own key, never on board streams. A failure or an exhausted budget keeps the old values and still sends finished.

// not a capId: board streams subscribe by capId (alphanumeric), so they can never land on this key
export const DESK_KEY = '#desk';
const active = { mergedInto: { $exists: false } } as const;
let chain: Promise<void> = Promise.resolve();

/** Queue a refresh of these matters (merged-away ids are skipped). Runs after the request returns, one refresh at a time. */
export function refreshTouched(ids: string[], why: string) {
  const unique = [...new Set(ids)];
  chain = chain.then(() => run(unique, why)).catch(e => console.error('item refresh failed:', e));
  return chain;
}
export const __refreshTest = { idle: () => chain };

async function run(ids: string[], why: string) {
  const items = await InboxItems.find({ ...active, _id: { $in: ids } }, { projection: { _id: 1, state: 1 } }).toArray();
  if (!items.length) return;
  const live = items.map(i => i._id);
  for (const itemId of live) emitOnly(DESK_KEY, { kind: 'item.summary', phase: 'started', itemId });
  try {
    if (!config.anthropicApiKey) return;
    // two model calls per matter at most (summary, decision), within the per-cycle cap
    const { countedModel } = triageCycle({ model: live.length * 2 });
    // a merge or move changes what the matter is: an AI doneWhen is rewritten by this decision (Raj's own stays)
    await writeInbox(async () => {
      await InboxItems.updateMany({ _id: { $in: live }, doneWhenBy: { $ne: 'raj' } }, { $set: { doneWhenStale: true } });
      for (const itemId of live) await signalItem(itemId, 'event', why);
    });
    try { await summarizeOpenItems(countedModel, { write: true, force: true, ids: live }); } catch { /* old values stay */ }
    try { await decidePending(countedModel, { write: true, ids: live, calls: live.length }); } catch { /* signals stay queued */ }
  } finally {
    for (const itemId of live) emitOnly(DESK_KEY, { kind: 'item.summary', phase: 'finished', itemId });
  }
}
