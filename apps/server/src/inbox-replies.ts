import { InboxItems } from '@darbar/core';
import type { InboxItemDoc } from '@darbar/core';
import { finishInboxMoves, writeInbox } from './inbox-items';

export const ITEM_OUTCOMES = ['resolved', 'rejected', 'needs_clarification'] as const;
type Outcome = typeof ITEM_OUTCOMES[number];
const active = { mergedInto: { $exists: false } } as const;

export function settleItem(id: string, outcome: Outcome, text: string, sourceId?: string, byRaj = false) {
  return writeInbox(async () => {
    await finishInboxMoves();
    const item = await InboxItems.findOne({ _id: id, ...active });
    if (!item) return { status: 404 as const, error: 'Item not found' };
    const source = item.sources.find(link => link.kind === 'slack' && (!sourceId || link.id === sourceId || !!link.absorbedIds?.includes(sourceId)));
    if (text && !source) return { status: 400 as const, error: 'Choose a Slack source for the reply draft' };
    if (outcome === 'needs_clarification' && !text) return { status: 400 as const, error: 'Write the question to ask in Slack' };
    // DAR-540: not Raj's Desk click: keep the draft, change no state, and let the decision weigh the request
    if (!byRaj) {
      if (text && source) {
        await InboxItems.updateOne({ _id: id, ...active }, { $set: { replyDraft: { sourceId: source.id, outcome, text } } });
      }
      const { signalItem } = await import('./item-decide');
      await signalItem(id, 'event', `A script or agent (not your Desk click) settled it as ${outcome.replace('_', ' ')}`);
      return { status: 202 as const, id };
    }
    const closed = outcome !== 'needs_clarification';
    const set: Partial<InboxItemDoc> = {
      state: closed ? 'done' : 'needs_you',
      why: outcome === 'resolved' ? 'You resolved it' : outcome === 'rejected' ? 'You declined it' : 'Clarification reply ready to send',
      closedAt: closed ? new Date() : null, closedBy: closed ? 'owner' : null,
      closedAtTs: closed ? item.lastActivityTs : null, reopenedAtTs: null,
    };
    if (text && source) {
      const draft = item.replyDraft;
      set.replyDraft = draft?.text === text && draft.sourceId === source.id && draft.outcome === outcome
        ? draft : { sourceId: source.id, outcome, text };
    }
    await InboxItems.updateOne({ _id: id, ...active }, {
      $set: set, $unset: { undo: '', ...(set.replyDraft ? {} : { replyDraft: '' }) },
    });
    return { status: 200 as const, id };
  });
}

