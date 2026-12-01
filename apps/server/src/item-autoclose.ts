import { InboxItems } from '@darbar/core';
import type { InboxItemDoc, InboxLinearSource } from '@darbar/core';
import { writeInbox } from './inbox-items';
import { linearFinished, prsFinished } from './item-sources';
import { signalItem } from './item-decide';

// DAR-506/534: keep PR and Linear state on sources current and raise signals for the central decision (item-decide.ts).
// Local state only: nothing here posts to Slack, GitHub or Linear.
const active = { mergedInto: { $exists: false } } as const;
const LINEAR_TTL_MS = 10 * 60_000;
const LINEAR_KEYS = 30;
const seen = new Map<string, { at: number; stateType: string | null }>();
export const __autocloseTest = { reset() { seen.clear(); } };

/** Keep Linear state on linked issue sources current, through the sync's own client (no key, no refresh). */
export async function refreshLinearSources() {
  const { currentLinearClient } = await import('./linear-sync');
  const client = currentLinearClient();
  if (!client?.issueByIdentifier) return;
  const items = await InboxItems.find({ ...active, state: { $ne: 'done' }, 'sources.kind': 'linear' }, { projection: { sources: 1 } }).toArray();
  const want = new Map<string, Set<string>>();
  for (const item of items) for (const s of item.sources) {
    if (s.kind !== 'linear' || s.entity === 'project' || (s.stateType !== undefined && linearFinished(s))) continue;
    const key = s.identifier.toUpperCase();
    want.set(key, (want.get(key) ?? new Set()).add(item._id));
  }
  for (const [identifier, ids] of [...want].slice(0, LINEAR_KEYS)) {
    let hit = seen.get(identifier);
    if (!hit || Date.now() - hit.at > LINEAR_TTL_MS) {
      try { hit = { at: Date.now(), stateType: (await client.issueByIdentifier(identifier))?.stateType ?? null }; } catch { hit = { at: Date.now(), stateType: null }; }
      seen.set(identifier, hit);
    }
    const stateType = hit.stateType;
    if (!stateType) continue;
    await writeInbox(async () => {
      for (const id of ids) {
        const doc = await InboxItems.findOne({ _id: id }, { projection: { sources: 1 } });
        if (!doc) continue;
        let changed = false;
        const sources = doc.sources.map(s => {
          if (s.kind !== 'linear' || s.identifier.toUpperCase() !== identifier || s.stateType === stateType) return s;
          changed = true;
          return { ...s, stateType } satisfies InboxLinearSource;
        });
        if (changed) {
          await InboxItems.updateOne({ _id: id }, { $set: { sources } });
          if (await InboxItems.findOne({ _id: id, state: { $ne: 'done' } }, { projection: { _id: 1 } })) await signalItem(id, 'linear', `Linear ${identifier} moved to ${stateType}`);
        }
      }
    });
  }
}

const prKeys = (sources: InboxItemDoc['sources']) =>
  [...new Set(sources.flatMap(s => s.kind === 'github' ? [`${s.repo}#${s.prNumber}`] : []))].sort();

/**
 * DAR-534: all of an open item's PRs merged or closed is a signal for the central decision, raised once per PR set. It closes nothing.
 * Returns the ids it signalled.
 */
export async function signalFinishedPrs() {
  const candidates = await InboxItems.find({ ...active, state: { $ne: 'done' }, 'sources.kind': 'github' }).toArray();
  const signalled: string[] = [];
  for (const candidate of candidates) {
    if (candidate.taskRef || !prsFinished(candidate.sources)) continue; // a task-linked item follows its task
    await writeInbox(async () => {
      const item = await InboxItems.findOne({ _id: candidate._id, ...active });
      if (!item || item.state === 'done' || item.taskRef || !prsFinished(item.sources)) return;
      const keys = prKeys(item.sources);
      if (item.prSignaledFor?.join() === keys.join()) return;
      const prs = item.sources.flatMap(s => s.kind === 'github' ? [`${s.repo}#${s.prNumber} ${s.prState}`] : []);
      await signalItem(item._id, 'prs_finished', `All linked PRs are merged or closed: ${prs.join(', ')}`);
      await InboxItems.updateOne({ _id: item._id }, { $set: { prSignaledFor: keys } });
      signalled.push(item._id);
    });
  }
  return signalled;
}
