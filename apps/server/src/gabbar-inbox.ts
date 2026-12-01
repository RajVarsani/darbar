import { config, InboxItems } from '@darbar/core';
import type { InboxItemDoc, InboxSlackSource, SlackInboxMessage } from '@darbar/core';
import { finishInboxMoves, itemKey, joinSource, releaseWaiting, slackMessageLink, syncMentionSources, writeInbox } from './inbox-items';
import { signalItem } from './item-decide';

type Report = {
  channel: string;
  channelType?: string;
  ts: string;
  threadTs?: string;
  senderId: string;
  senderName: string;
  text: string;
  summary: string;
  attachments: string[];
};

const active = { mergedInto: { $exists: false } } as const;
// DAR-529: a thread can live on several items (a copied source); open ones first
async function gabbarThreadItems(channel: string, threadTs: string) {
  const owners = await InboxItems.find({
    ...active, sources: { $elemMatch: { kind: 'slack', channel, threadTs } },
  }).sort({ lastActivityTs: -1 }).toArray();
  return [...owners.filter(i => i.state !== 'done'), ...owners.filter(i => i.state === 'done')];
}
export async function gabbarThreadItem(channel: string, threadTs: string) {
  return (await gabbarThreadItems(channel, threadTs))[0] ?? null;
}

export function recordGabbarItem(report: Report) {
  return writeInbox(async () => {
    await finishInboxMoves();
    const { channel, ts, senderId, senderName, text, attachments, channelType } = report;
    const threadTs = report.threadTs || ts;
    const conversationId = channelType === 'im' || channelType === 'mpim' ? channel + ':dm' : channel + ':' + threadTs;
    const message: SlackInboxMessage = {
      ts, user: senderId, userName: senderName, text, attachments,
      via: senderId === config.gabbarOwnerId ? 'raj' : null,
    };
    const source: InboxSlackSource = {
      kind: 'slack', id: itemKey('gabbar', channel, ts), conversationId,
      channel, threadTs, fromTs: ts, toTs: ts, messageTs: [ts], gabbarMessage: message,
      permalink: '', label: 'Gabbar intake', participantIds: [senderId],
    };
    source.permalink = slackMessageLink(source, ts);
    const existing = await InboxItems.find({
      ...active, sources: { $elemMatch: { kind: 'slack', channel, messageTs: ts } },
    }).toArray();
    if (existing.length) {
      for (const e of existing) {
        if (attachments.length) await joinSource(e._id, source);
        await syncMentionSources(e._id);
      }
      return { id: existing[0]!._id, joined: true };
    }
    // DAR-497: a top-level message can be the root of a thread an item already owns; a DM stream has no thread
    const dm = channelType === 'im' || channelType === 'mpim';
    const owners = report.threadTs || !dm ? await gabbarThreadItems(channel, threadTs) : [];
    const previous = owners[0] ?? null;
    const id = previous?._id ?? itemKey('gabbar-item', channel, ts);
    if (previous) {
      // the message joins every item that holds the thread; whether it reopens one is the central decision's call (DAR-534)
      for (const owner of owners) {
        const newer = Number(ts) > Number(owner.lastActivityTs);
        const joined = await joinSource(owner._id, source, newer ? { set: { lastActivityTs: ts }, unset: { undo: '' } } : {});
        if (joined && newer) await signalItem(owner._id, 'gabbar', `New message via Gabbar from ${senderName}: ${text}`);
        await releaseWaiting(owner._id, [message]);
        if (owner._id !== id) await syncMentionSources(owner._id);
      }
    } else {
      const summary = report.summary || text || 'Attachment via Gabbar';
      const doc: InboxItemDoc = {
        _id: id, title: summary.split('\n')[0]!.slice(0, 120), summary: summary.slice(0, 500),
        state: 'needs_routing', why: 'New report via Gabbar', project: null, taskRef: null,
        sources: [source], lastActivityTs: ts, closedAt: null, closedBy: null,
      };
      const created = await InboxItems.updateOne({ _id: id }, { $setOnInsert: doc }, { upsert: true });
      if (created.upsertedCount) await signalItem(id, 'event', `New matter opened via Gabbar: ${doc.title}`);
    }
    await syncMentionSources(id);
    return { id, joined: !!previous };
  });
}

