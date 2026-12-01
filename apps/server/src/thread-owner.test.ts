import { afterAll, afterEach, beforeEach, expect, test } from 'bun:test';
import { config, InboxItems, SlackThreads } from '@darbar/core';
import type { InboxItemDoc, InboxSlackSource, SlackInboxMessage, SlackThreadDoc } from '@darbar/core';
import { req, reset, stubTriage, teardown } from './test-harness';
import { itemTriagePass } from './inbox-item-triage';
import { __triageTest } from './slack-triage';
import { itemKey } from './inbox-items';

const owner = 'U0RAJ';
const channel = 'C0OWNED001';
const root = '1796040000.000000';
const ts = (n: number) => `${1796040000 + n}.000000`;
const saved = { anthropicApiKey: config.anthropicApiKey, gabbarOwnerId: config.gabbarOwnerId };
const msg = (n: number, text: string): SlackInboxMessage => ({ ts: ts(n), user: 'U0OTHER', userName: 'Ada', text, via: null });
const source = (conversationId: string, tss: string[], threadTs: string | null): InboxSlackSource => ({
  kind: 'slack', id: itemKey('s', conversationId, ...tss), conversationId, channel, threadTs,
  fromTs: tss[0]!, toTs: tss.at(-1)!, messageTs: tss, permalink: 'https://x', label: '#owned', participantIds: ['U0OTHER'],
});
const item = (id: string, state: InboxItemDoc['state'], sources: InboxSlackSource[], over: Partial<InboxItemDoc> = {}): InboxItemDoc => ({
  _id: id, title: id, summary: id, state, why: 'seed', project: null, taskRef: null, sources,
  lastActivityTs: sources.at(-1)!.toTs, closedAt: state === 'done' ? new Date() : null, closedBy: state === 'done' ? 'owner' : null, ...over,
});
const thread = (messages: SlackInboxMessage[], through: string): SlackThreadDoc => ({
  _id: channel + ':' + root, channel, channelKind: 'channel', channelName: '#owned', threadTs: root, title: 't',
  participants: [{ id: 'U0OTHER', name: 'Ada' }], messages, messageCount: messages.length, lastTs: messages.at(-1)!.ts,
  lastInboundTs: messages.at(-1)!.ts, lastOutboundTs: null, reason: 'participant', closedAt: null, closedAtTs: null,
  project: null, projectSource: null, taskRef: null, feedbackRef: null, itemTriage: { through },
  checkedAt: new Date(), createdAt: new Date(), updatedAt: new Date(),
});
const decide = (over: Record<string, unknown>) => ({ messages: [1], action: 'new', title: 'Export again', summary: 'Ada wants the export again',
  itemId: null, state: 'needs_you', why: 'You owe Ada the export', project: null, taskRef: null, ...over });

beforeEach(async () => {
  await reset();
  __triageTest.reset();
  Object.assign(config, { anthropicApiKey: 'synthetic-fixture', gabbarOwnerId: owner });
});
afterEach(() => {
  __triageTest.restore();
  __triageTest.reset();
  Object.assign(config, saved);
});
afterAll(teardown);

test('a new ask in a thread owned by a done item joins that item and the decision reopens it (no second item)', async () => {
  const thr = channel + ':' + root;
  await InboxItems.insertOne(item('a'.repeat(32), 'done', [source(thr, [ts(1)], root)]));
  await SlackThreads.insertOne(thread([msg(1, 'Please send the export'), msg(2, 'Can you send the export again?')], ts(1)));
  const seen = stubTriage(() => [decide({ messages: [1] })], () => ({ action: 'needs_routing', openAsk: true, reason: 'Ada asks for the export again', nextOwner: 'raj', owedAsk: 'Can you send the export again?' }));
  await itemTriagePass(owner, '0');
  expect(seen.map(v => v.signals.map(s => s.kind))).toEqual([['message']]);
  const items = await InboxItems.find({}).toArray();
  expect(items).toHaveLength(1);
  expect(items[0]).toMatchObject({ _id: 'a'.repeat(32), state: 'needs_routing', closedBy: null, lastActivityTs: ts(2) });
  expect(items[0]!.sources).toHaveLength(1);
  expect((items[0]!.sources[0] as InboxSlackSource).messageTs).toEqual([ts(1), ts(2)]);
});

test('a model join to a different item cannot split a thread another item owns', async () => {
  const thr = channel + ':' + root;
  await InboxItems.insertOne(item('a'.repeat(32), 'waiting', [source(thr, [ts(1)], root)]));
  await InboxItems.insertOne(item('b'.repeat(32), 'needs_you', [source(channel + ':1795000000.000000', ['1795000000.000000'], '1795000000.000000')]));
  await SlackThreads.insertOne(thread([msg(1, 'Please send the export'), msg(2, 'Can you send the export again?')], ts(1)));
  stubTriage(() => [decide({ action: 'join', itemId: 'b'.repeat(32), title: null, summary: null })], () => ({ action: 'needs_routing', openAsk: true, reason: 'Ada asks again', nextOwner: 'raj' }));
  await itemTriagePass(owner, '0');
  const b = (await InboxItems.findOne({ _id: 'b'.repeat(32) }))!;
  const a = (await InboxItems.findOne({ _id: 'a'.repeat(32) }))!;
  expect(b.sources).toHaveLength(1);
  expect(a.state).toBe('needs_routing');
  expect((a.sources[0] as InboxSlackSource).messageTs).toEqual([ts(1), ts(2)]);
});

test('a Gabbar message that is the root of a thread an item already owns joins and reopens it', async () => {
  const thr = channel + ':' + root;
  await InboxItems.insertOne(item('c'.repeat(32), 'done', [source(thr, [ts(3)], root)]));
  const res = await req<{ id: string }>('POST', '/desk/gabbar', {
    channel, channelType: 'channel', ts: root, senderId: owner, senderName: 'Raj', text: 'filing the root',
  });
  expect(res.body.id).toBe('c'.repeat(32));
  expect(await InboxItems.countDocuments({})).toBe(1);
  const doc = (await InboxItems.findOne({}))!;
  expect(doc.sources).toHaveLength(1);
  expect((doc.sources[0] as InboxSlackSource).messageTs).toEqual([root, ts(3)]);
});

test('two obligations in one DM stream stay two items', async () => {
  const dm = channel + ':dm';
  await InboxItems.insertOne(item('d'.repeat(32), 'done', [source(dm, [ts(1)], null)]));
  await SlackThreads.insertOne({ ...thread([msg(1, 'Please send the export'), msg(2, 'Can you check stage?')], ts(1)), _id: dm, channelKind: 'im', threadTs: null });
  __triageTest.setModel(async () => ({ text: JSON.stringify({ groups: [decide({ messages: [1], title: 'Check stage', summary: 'Ada asks about stage' })] }), inputTokens: 1, outputTokens: 1 }));
  await itemTriagePass(owner, '0');
  expect(await InboxItems.countDocuments({})).toBe(2);
});
