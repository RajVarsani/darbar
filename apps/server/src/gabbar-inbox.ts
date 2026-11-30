import { config, InboxItems } from '@darbar/core';
import type { InboxItemDoc, InboxSlackSource, SlackInboxMessage } from '@darbar/core';
import { finishInboxMoves, itemKey, releaseWaiting, slackMessageLink, writeInbox } from './inbox-items';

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
export async function gabbarThreadItem(channel: string, threadTs: string) {
  return InboxItems.findOne({
    ...active, sources: { $elemMatch: { kind: 'slack', channel, threadTs } },
  }, { sort: { lastActivityTs: -1 } });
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
    const existing = await InboxItems.findOne({
      ...active, sources: { $elemMatch: { kind: 'slack', channel, messageTs: ts } },
    });
    if (existing) {
      if (attachments.length) {
        await InboxItems.updateOne({ _id: existing._id, 'sources.id': { $ne: source.id } }, { $push: { sources: source } });
      }
      return { id: existing._id, joined: true };
    }
    const previous = report.threadTs ? await gabbarThreadItem(channel, threadTs) : null;
    const id = previous?._id ?? itemKey('gabbar-item', channel, ts);
    if (previous) {
      const newer = Number(ts) > Number(previous.lastActivityTs);
      const reopen = newer && (previous.state === 'done' || previous.state === 'waiting');
      await InboxItems.updateOne({ _id: id, 'sources.id': { $ne: source.id } }, {
        $push: { sources: source },
        ...(newer ? { $set: {
          lastActivityTs: ts,
          ...(reopen ? { state: previous.taskRef ? 'needs_you' : 'needs_routing', why: 'New reply via Gabbar',
            closedAt: null, closedBy: null, closedAtTs: null } : {}),
        }, $unset: { undo: '' } } : {}),
      });
      await releaseWaiting(id, [message]);
    } else {
      const summary = report.summary || text || 'Attachment via Gabbar';
      const doc: InboxItemDoc = {
        _id: id, title: summary.split('\n')[0]!.slice(0, 120), summary: summary.slice(0, 500),
        state: 'needs_routing', why: 'New report via Gabbar', project: null, taskRef: null,
        sources: [source], lastActivityTs: ts, closedAt: null, closedBy: null,
      };
      await InboxItems.updateOne({ _id: id }, { $setOnInsert: doc }, { upsert: true });
    }
    return { id, joined: !!previous };
  });
}

