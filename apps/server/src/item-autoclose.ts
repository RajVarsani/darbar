import { config, InboxItems } from '@darbar/core';
import type { InboxItemDoc, InboxLinearSource } from '@darbar/core';
import { writeInbox } from './inbox-items';
import { linearFinished, prsFinished } from './item-sources';

// DAR-506: close an item whose PRs are all merged or closed (and whose Linear issues are done or canceled).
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
        if (changed) await InboxItems.updateOne({ _id: id }, { $set: { sources } });
      }
    });
  }
}

/**
 * A thread with a non-review ask ("please deploy <PR>") is not finished by its PRs. A Slack source counts as review-only when triage
 * saw only review requests in it, or when it lives in the PR review channel, where every thread is a review request.
 */
const holdsOtherAsk = (sources: InboxItemDoc['sources']) =>
  sources.some(s => s.kind === 'slack' && !s.reviewPrs?.length && !(config.gabbarPRReviewChannelId && s.channel === config.gabbarPRReviewChannelId));

const prKeys = (sources: { kind: string; repo?: string; prNumber?: number }[]) =>
  [...new Set(sources.flatMap(s => s.kind === 'github' ? [`${s.repo}#${s.prNumber}`] : []))].sort();

/** Returns the ids it closed. Items an orchestrator holds through a task are left to the task. */
export async function closeFinishedItems() {
  const candidates = await InboxItems.find({ ...active, state: { $ne: 'done' }, taskRef: null, 'sources.kind': 'github' }).toArray();
  const closed: string[] = [];
  for (const candidate of candidates) {
    if (!prsFinished(candidate.sources) || holdsOtherAsk(candidate.sources)) continue;
    await writeInbox(async () => {
      const item = await InboxItems.findOne({ _id: candidate._id, ...active });
      if (!item || item.state === 'done' || item.taskRef || !prsFinished(item.sources)) return;
      if (holdsOtherAsk(item.sources)) return;
      const keys = prKeys(item.sources);
      // a reopen sticks: closed once for this set of PRs, or reopened by hand with nothing newer since
      if (item.autoClosedFor?.join() === keys.join() || Number(item.reopenedAtTs ?? 0) >= Number(item.lastActivityTs)) return;
      const allMerged = item.sources.every(s => s.kind !== 'github' || s.prState === 'merged');
      await InboxItems.updateOne({ _id: item._id, state: { $ne: 'done' } }, {
        $set: { state: 'done', why: allMerged ? 'PRs merged' : 'PRs merged or closed', closedAt: new Date(), closedBy: 'merge', closedAtTs: null, autoClosedFor: keys },
        $unset: { undo: '' },
      });
      closed.push(item._id);
    });
  }
  return closed;
}
