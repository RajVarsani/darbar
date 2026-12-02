import { InboxItems, SlackThreads } from '@darbar/core';
import type { InboxItemSource, InboxSlackSource, SlackInboxMessage } from '@darbar/core';
import { writeInbox } from './inbox-items';
import { signalItem } from './item-decide';

// DAR-538: a Slack edit or delete reaches every stored copy of the message: the thread cache, and every item holding that thread
// (DAR-529 multi-owner) or the message as a Gabbar intake. Each changed item gets an `edited`/`deleted` signal for the central decision
// (DAR-534) and its living summary basis is cleared so DAR-521 rewrites it. Read-only towards Slack: nothing here calls Slack.

export type SlackEdit = { channel: string; ts: string; threadTs?: string | null; dm?: boolean; deleted: boolean; text?: string };

const active = { mergedInto: { $exists: false } } as const;
const num = (ts: string) => Number(ts);

function editMessages(list: SlackInboxMessage[] | undefined, e: SlackEdit) {
  if (!list) return { list, hit: false };
  if (e.deleted) {
    const next = list.filter(m => m.ts !== e.ts);
    return { list: next, hit: next.length !== list.length };
  }
  let hit = false;
  const next = list.map(m => {
    if (m.ts !== e.ts || m.text === e.text) return m;
    hit = true;
    const { blocks: _stale, ...rest } = m;
    return { ...rest, text: e.text!, edited: true };
  });
  return { list: next, hit };
}

/** One Slack source after the edit, or null when nothing of it changed. A delete that empties a source leaves `messageTs: []`. */
function editSource(s: InboxSlackSource, e: SlackEdit): InboxSlackSource | null {
  let changed = false;
  let next: InboxSlackSource = { ...s };
  const msgs = editMessages(s.sourceMessages, e);
  if (msgs.hit) { next.sourceMessages = msgs.list; changed = true; }
  if (s.gabbarMessage?.ts === e.ts) {
    if (e.deleted) { const { gabbarMessage: _drop, ...rest } = next; next = rest; changed = true; }
    else if (s.gabbarMessage.text !== e.text) { next.gabbarMessage = { ...s.gabbarMessage, text: e.text!, edited: true }; changed = true; }
  }
  if (e.deleted && s.messageTs?.includes(e.ts)) {
    const messageTs = s.messageTs.filter(t => t !== e.ts);
    next.messageTs = messageTs;
    next.intakeTs = s.intakeTs?.filter(t => t !== e.ts);
    if (messageTs.length) {
      next.fromTs = messageTs.reduce((a, b) => num(b) < num(a) ? b : a);
      next.toTs = messageTs.reduce((a, b) => num(b) > num(a) ? b : a);
    }
    changed = true;
  }
  return changed ? next : null;
}

/** Apply one Slack edit or delete everywhere it is stored. Idempotent: a retry finds nothing to change. */
export function applySlackEdit(e: SlackEdit) {
  return writeInbox(async () => {
    const conversationId = e.dm ? `${e.channel}:dm` : `${e.channel}:${e.threadTs || e.ts}`;
    let threads = 0;
    const t = await SlackThreads.findOne({ _id: conversationId }, { projection: { messages: 1, messageCount: 1, lastTs: 1 } });
    if (t) {
      const { list, hit } = editMessages(t.messages, e);
      if (hit) {
        await SlackThreads.updateOne({ _id: conversationId }, {
          $set: { messages: list!, ...(e.deleted ? { messageCount: Math.max(list!.length, t.messageCount - 1), ...(t.lastTs === e.ts && list!.length ? { lastTs: list!.at(-1)!.ts } : {}) } : {}) },
          $unset: { triage: '' },
        });
        threads++;
      }
    }
    const holders = await InboxItems.find({ ...active, sources: { $elemMatch: { kind: 'slack', $or: [
      { conversationId }, { channel: e.channel, messageTs: e.ts }, { channel: e.channel, 'gabbarMessage.ts': e.ts },
    ] } } }).toArray();
    let items = 0;
    for (const item of holders) {
      let changed = false;
      let sources: InboxItemSource[] = item.sources.map(s => {
        if (s.kind !== 'slack' || s.channel !== e.channel) return s;
        const next = editSource(s, e);
        if (!next) return s;
        changed = true;
        return next;
      });
      if (!changed) continue;
      // a source a delete emptied goes, unless it is the item's last
      const empty = (s: InboxItemSource) => s.kind === 'slack' && !!s.messageTs && !s.messageTs.length && !s.gabbarMessage;
      if (sources.some(s => !empty(s))) sources = sources.filter(s => !empty(s));
      await InboxItems.updateOne({ _id: item._id }, { $set: { sources }, $unset: { aiBasis: '' } });
      await signalItem(item._id, e.deleted ? 'deleted' : 'edited', e.deleted ? 'A message was deleted in Slack' : `A message was edited in Slack, now: ${e.text}`);
      items++;
    }
    if (threads || items) console.log('audit slack-edit ' + JSON.stringify({ kind: e.deleted ? 'delete' : 'edit', channel: e.channel, ts: e.ts, threads, items }));
    return { threads, items };
  });
}
