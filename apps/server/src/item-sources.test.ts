import { afterAll, beforeEach, expect, test } from 'bun:test';
import { InboxItems, SlackInboxMeta, SlackThreads } from '@darbar/core';
import type { InboxGithubSource, InboxItemDoc, InboxLinearSource, InboxSlackSource, SlackInboxMessage, SlackThreadDoc } from '@darbar/core';
import { req, reset, teardown } from './test-harness';
import { __directoryTest } from './slack-directory';
import { addSource, collapseItemSources, isGabbarReceipt, sourceKey } from './item-sources';
import { itemKey, slackSource } from './inbox-items';
import { itemTriagePass } from './inbox-item-triage';
import { __triageTest } from './slack-triage';
import { config } from '@darbar/core';

const channel = 'C0THREADS1';
const root = '1796040000.000000';
const ts = (n: number) => `${1796040000 + n}.000000`;
const msg = (n: number, text = 'm' + n, over: Partial<SlackInboxMessage> = {}): SlackInboxMessage =>
  ({ ts: ts(n), user: 'U0OTHER', userName: 'Ada', text, via: null, ...over });
const receipt = (n: number, text = 'Added to <http://localhost:4899/inbox?item=abc123|Raj’s inbox item>.') =>
  msg(n, text, { user: 'U0GABBAR', userName: 'Gabbar', via: 'gabbar', bot: true });
const slack = (label: string, tss: string[], over: Partial<InboxSlackSource> = {}): InboxSlackSource => ({
  kind: 'slack', id: itemKey('s', label, ...tss), conversationId: channel + ':' + root, channel, threadTs: root,
  fromTs: tss[0]!, toTs: tss.at(-1)!, messageTs: tss, permalink: 'https://x/' + tss[0], label, participantIds: ['U0OTHER'], ...over,
});
const github = (reviewId: string, state = 'COMMENTED'): InboxGithubSource => ({
  kind: 'github', id: itemKey('gh', reviewId), repo: 'acme/app', prNumber: 7, reviewId, author: 'dev', state,
  permalink: 'https://github.com/acme/app/pull/7#pullrequestreview-' + reviewId, label: 'acme/app#7 review by dev',
});
const linear = (event: 'status' | 'mention', detail: string): InboxLinearSource => ({
  kind: 'linear', id: itemKey('lin', event, detail), issueId: 'iss-1', identifier: 'DAR-1', event, detail,
  permalink: 'https://linear.app/x/' + detail, label: 'DAR-1 ' + detail,
});

beforeEach(async () => {
  await reset();
  await SlackInboxMeta.deleteMany({});
  __directoryTest.setFetch(async () => null);
});
afterAll(teardown);

test('receipt filter drops only Gabbar-authored "Added to" posts', () => {
  expect(isGabbarReceipt(receipt(1))).toBe(true);
  expect(isGabbarReceipt(receipt(1, 'Added to Raj’s inbox item.'))).toBe(true);
  expect(isGabbarReceipt(receipt(1, 'Added to <http://localhost:4899/inbox?item=abc|Raj’s desk item>.'))).toBe(true);
  expect(isGabbarReceipt(receipt(1, 'filed as `ONCALL-FB-21` with your screenshot'))).toBe(false);
  expect(isGabbarReceipt(msg(1, 'Added to Raj’s inbox item.'))).toBe(false);
});

test('slackSource never stores receipts as thread content', () => {
  const t = { _id: channel + ':' + root, channel, threadTs: root, channelName: '#pr-reviews', participants: [], lastTs: ts(3), messages: [] } as unknown as SlackThreadDoc;
  const source = slackSource(t, [msg(1), receipt(2), msg(3)]);
  expect(source.messageTs).toEqual([ts(1), ts(3)]);
  expect(source.sourceMessages?.map(m => m.ts)).toEqual([ts(1), ts(3)]);
  expect(source.toTs).toBe(ts(3));
});

test('a source is keyed by thread, PR and Linear issue', () => {
  expect(sourceKey(slack('a', [ts(1)]))).toBe(sourceKey(slack('b', [ts(9)])));
  expect(sourceKey(slack('a', [ts(1)]))).not.toBe(sourceKey(slack('a', [ts(1)], { conversationId: channel + ':' + ts(5) })));
  expect(sourceKey(github('1'))).toBe(sourceKey(github('2')));
  expect(sourceKey(linear('status', 'x'))).toBe(sourceKey(linear('mention', 'y')));
});

test('joining ten messages one by one keeps one source', () => {
  let sources: InboxSlackSource[] = [];
  for (let n = 1; n <= 10; n++) {
    sources = addSource(sources, slack('#pr-reviews', [ts(n)], { sourceMessages: [msg(n)] })).sources as InboxSlackSource[];
  }
  expect(sources).toHaveLength(1);
  expect(sources[0]!.messageTs).toHaveLength(10);
  expect(sources[0]!.sourceMessages).toHaveLength(10);
  expect(sources[0]!.fromTs).toBe(ts(1));
  expect(sources[0]!.toTs).toBe(ts(10));
});

test('a Gabbar intake and a synced message of one thread share a source, and retries are no-ops', () => {
  const synced = slack('#pr-reviews', [ts(1), ts(2)], { sourceMessages: [msg(1), msg(2)] });
  const intake = slack('Gabbar intake', [ts(3)], { gabbarMessage: msg(3, 'filed', { via: 'raj', user: 'U0RAJ' }) });
  const joined = addSource([synced], intake);
  const [only] = joined.sources as InboxSlackSource[];
  expect(joined.sources).toHaveLength(1);
  expect(only).toMatchObject({ id: synced.id, label: '#pr-reviews', intakeTs: [ts(3)], messageTs: [ts(1), ts(2), ts(3)] });
  expect(only!.gabbarMessage).toBeUndefined();
  expect(only!.sourceMessages!.map(m => m.ts)).toEqual([ts(1), ts(2), ts(3)]);
  expect(addSource(joined.sources, intake)).toMatchObject({ changed: false });
  expect(addSource(joined.sources, synced)).toMatchObject({ changed: false });
  const other = slack('#pr-reviews', [ts(4)], { conversationId: channel + ':' + ts(4), threadTs: ts(4) });
  expect(addSource(joined.sources, other).sources).toHaveLength(2);
});

test('GitHub reviews of one PR and Linear updates of one issue each collapse to one source', () => {
  const gh = addSource(addSource([github('1')], github('2', 'APPROVED')).sources, github('3', 'CHANGES_REQUESTED'));
  const [pr] = gh.sources as InboxGithubSource[];
  expect(gh.sources).toHaveLength(1);
  expect(pr).toMatchObject({ id: github('1').id, state: 'CHANGES_REQUESTED', absorbedIds: [github('2').id, github('3').id] });
  expect(pr!.reviews!.map(r => r.reviewId)).toEqual(['1', '2', '3']);
  const lin = addSource([linear('status', 'In Progress')], linear('mention', 'Raj was mentioned'));
  expect(lin.sources).toHaveLength(1);
  expect((lin.sources[0] as InboxLinearSource).event).toBe('mention');
});

test('migration step collapses the 14-chip item and strips receipts, including cache-only ones', () => {
  const sources = Array.from({ length: 14 }, (_, i) => i % 2
    ? slack('Gabbar intake', [ts(i + 1)], { gabbarMessage: msg(i + 1, 'filed ' + i, { via: 'raj', user: 'U0RAJ' }) })
    : slack('#pr-reviews', [ts(i + 1)], { sourceMessages: [msg(i + 1)] }));
  sources.push(slack('#pr-reviews', [ts(20), ts(21)], { sourceMessages: [receipt(20)] }));
  const cache = new Map([[channel + ':' + root, new Set([ts(21)])]]);
  const res = collapseItemSources(sources, cache);
  expect(res.sources).toHaveLength(1);
  const [one] = res.sources as InboxSlackSource[];
  expect(one!.messageTs).toHaveLength(14);
  expect(one!.messageTs).not.toContain(ts(20));
  expect(one!.messageTs).not.toContain(ts(21));
  expect(res.receiptsRemoved).toBe(2);
  expect(res.idMap.get(sources[3]!.id)).toBe(sources[0]!.id);
  expect(res.sources.every(s => s.kind === 'slack' && !s.sourceMessages?.some(isGabbarReceipt))).toBe(true);
  expect(collapseItemSources(res.sources, cache)).toMatchObject({ receiptsRemoved: 0, emptySourcesDropped: 0 });
});

test('Desk API: Gabbar replies in a thread grow one source, receipts in the thread cache stay hidden, authors resolve', async () => {
  const base = { channel, channelType: 'channel', senderId: 'U0RAJ', senderName: 'Raj' };
  const first = await req<{ id: string }>('POST', '/desk/gabbar', { ...base, ts: ts(1), threadTs: root, text: 'one <@U0OTHER> in <#C0OTHER123>' });
  for (let n = 2; n <= 5; n++) await req('POST', '/desk/gabbar', { ...base, ts: ts(n), threadTs: root, text: 'm' + n });
  await SlackThreads.insertOne({
    _id: channel + ':' + root, channel, channelKind: 'channel', channelName: '#pr-reviews', threadTs: root, title: 't',
    participants: [], messages: [msg(1, 'one <@U0OTHER> in <#C0OTHER123>'), receipt(6)], messageCount: 2, lastTs: ts(6), lastInboundTs: null, lastOutboundTs: null,
    reason: 'participant', closedAt: null, closedAtTs: null, project: null, projectSource: null, taskRef: null, feedbackRef: null,
    checkedAt: new Date(), createdAt: new Date(), updatedAt: new Date(),
  } as SlackThreadDoc);
  const doc = (await InboxItems.findOne({ _id: first.body.id }))! as InboxItemDoc;
  expect(doc.sources).toHaveLength(1);
  // old-shape row: no messageTs, so the source spans a range that would cover the cached receipt
  const { messageTs: _drop, ...bare } = doc.sources[0] as InboxSlackSource;
  await InboxItems.updateOne({ _id: doc._id }, { $set: { sources: [{ ...bare, toTs: ts(7) }] } });
  __directoryTest.setFetch(async (method, id) => method === 'users.info'
    ? { ok: true, user: { name: 'ada', profile: { display_name: 'Ada K', image_72: 'https://avatars.example/a.png' } } }
    : { ok: true, channel: { name: 'pr-reviews-' + id.slice(-2) } });
  const item = await req<{ sources: unknown[]; messages: { ts: string; text: string; author: { id: string; name: string; avatarUrl: string | null } }[]; users: Record<string, { name: string }>; channels: Record<string, { name: string }> }>('GET', '/desk/items/' + doc._id);
  expect(item.body.sources).toHaveLength(1);
  expect(item.body.messages.map(m => m.ts)).toEqual([ts(1), ts(2), ts(3), ts(4), ts(5)]);
  expect(item.body.messages[0]!.author).toEqual({ id: 'U0OTHER', name: 'Ada', avatarUrl: 'https://avatars.example/a.png' });
  expect(item.body.messages[1]!.author).toEqual({ id: 'U0RAJ', name: 'Raj', avatarUrl: 'https://avatars.example/a.png' });
  expect(item.body.users['U0OTHER']).toMatchObject({ name: 'Ada K' });
  expect(item.body.channels['C0OTHER123']).toEqual({ name: 'pr-reviews-23' });
  expect(JSON.stringify(item.body)).not.toContain('Added to');
});

test('triage skips receipt-only arrivals without a model call and moves the cursor', async () => {
  Object.assign(config, { anthropicApiKey: 'synthetic-fixture', gabbarOwnerId: 'U0RAJ' });
  let calls = 0;
  __triageTest.setModel(async () => { calls++; return { text: '{"groups":[]}', inputTokens: 1, outputTokens: 1 }; });
  await SlackThreads.insertOne({
    _id: channel + ':' + root, channel, channelKind: 'channel', channelName: '#pr-reviews', threadTs: root, title: 't',
    participants: [{ id: 'U0OTHER', name: 'Ada' }], messages: [msg(1), receipt(2)], messageCount: 2, lastTs: ts(2),
    lastInboundTs: ts(1), lastOutboundTs: null, reason: 'participant', closedAt: null, closedAtTs: null, project: null,
    projectSource: null, taskRef: null, feedbackRef: null, itemTriage: { through: ts(1) },
    checkedAt: new Date(), createdAt: new Date(), updatedAt: new Date(),
  } as SlackThreadDoc);
  await itemTriagePass('U0RAJ', '0');
  expect(calls).toBe(0);
  expect((await SlackThreads.findOne({ _id: channel + ':' + root }))!.itemTriage?.through).toBe(ts(2));
  __triageTest.restore();
  __triageTest.reset();
});

test('adding to an item that already holds two sources for one thread folds them into one', () => {
  const a = slack('#pr-reviews', [ts(1)], { sourceMessages: [msg(1)] });
  const b = { ...slack('#pr-reviews', [ts(2)], { sourceMessages: [msg(2)] }), id: 'later' };
  const other = slack('#x', [ts(5)], { conversationId: channel + ':' + ts(5), threadTs: ts(5) });
  const next = addSource([a, other, b], slack('#pr-reviews', [ts(3)], { sourceMessages: [msg(3)] }));
  const mine = next.sources.filter(s => s.kind === 'slack' && s.conversationId === a.conversationId) as InboxSlackSource[];
  expect(next.sources).toHaveLength(2);
  expect(mine).toHaveLength(1);
  expect(mine[0]!.messageTs).toEqual([ts(1), ts(2), ts(3)]);
  expect(mine[0]!.id).toBe(a.id);
});
