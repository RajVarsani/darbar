// DAR-538: Slack edits and deletes reach stored threads and every item that holds them. Scratch db, no Slack calls.
import { afterAll, beforeEach, expect, test } from 'bun:test';
import { config, InboxItems, SlackThreads } from '@darbar/core';
import type { InboxItemDoc, InboxSlackSource, SlackInboxMessage, SlackThreadDoc } from '@darbar/core';
import { api, req, reset, teardown } from './test-harness';
import { itemKey } from './inbox-items';

const RAJ = 'U0RAJ', ADA = 'U0ADA', CH = 'C0EDITS001';
const root = '1796040000.000000';
const ts = (n: number) => `${1796040000 + n}.000000`;
const conv = `${CH}:${root}`;
const A = 'a'.repeat(32), B = 'b'.repeat(32), G = 'c'.repeat(32);
const m1: SlackInboxMessage = { ts: root, user: ADA, userName: 'Ada', text: 'can you review this?', via: null };
const m2: SlackInboxMessage = { ts: ts(2), user: RAJ, userName: 'Raj', text: 'helo', via: 'raj' };
const source = (id: string, messages: SlackInboxMessage[]): InboxSlackSource => ({
  kind: 'slack', id, conversationId: conv, channel: CH, threadTs: root, fromTs: messages[0]!.ts, toTs: messages.at(-1)!.ts,
  messageTs: messages.map(m => m.ts), sourceMessages: messages, permalink: 'x', label: '#edits', participantIds: [ADA],
});
const item = (id: string, sources: InboxItemDoc['sources']): InboxItemDoc => ({
  _id: id, title: 't', summary: 's', state: 'needs_you', why: 'w', project: null, taskRef: null, sources, lastActivityTs: ts(2),
  closedAt: null, closedBy: null, aiSummary: 'Ada wants a review', aiBasis: 'old', aiAt: new Date(),
});
const thread = (): SlackThreadDoc => ({
  _id: conv, channel: CH, channelKind: 'channel', channelName: '#edits', threadTs: root, title: 't', participants: [{ id: ADA, name: 'Ada' }],
  messages: [m1, m2], messageCount: 2, lastTs: ts(2), lastInboundTs: root, lastOutboundTs: ts(2), reason: 'participant',
  closedAt: null, closedAtTs: null, project: null, projectSource: null, taskRef: null, feedbackRef: null, itemTriage: { through: ts(2) },
  checkedAt: new Date(), createdAt: new Date(), updatedAt: new Date(),
});
const saved = { gabbarOwnerId: config.gabbarOwnerId };
const edit = (body: Record<string, unknown>) => req<any>('POST', '/desk/gabbar/edit', body);

beforeEach(async () => {
  await reset();
  config.gabbarOwnerId = RAJ;
  await SlackThreads.insertOne(thread());
  // DAR-529 multi-owner: two items hold the thread; a third holds Raj's message as a Gabbar intake
  await InboxItems.insertMany([
    item(A, [source(itemKey('a'), [m1, m2])]),
    item(B, [source(itemKey('b'), [m1, m2])]),
    item(G, [{ ...source(itemKey('g'), [m2]), conversationId: `${CH}:${ts(2)}`, threadTs: ts(2), sourceMessages: undefined, gabbarMessage: m2, intakeTs: [ts(2)] }]),
  ]);
});
afterAll(async () => { Object.assign(config, saved); await teardown(); });

test('a Slack delete removes the message from the thread and from every item that holds it, and signals the decision', async () => {
  const res = await edit({ channel: CH, channelType: 'channel', ts: ts(2), threadTs: root, deleted: 'true' });
  expect(res.status).toBe(200);
  expect(res.body).toMatchObject({ threads: 1, items: 3 });
  const t = (await SlackThreads.findOne({ _id: conv }))!;
  expect(t.messages.map(m => m.ts)).toEqual([root]);
  expect(t.messageCount).toBe(1);
  for (const id of [A, B]) {
    const d = (await InboxItems.findOne({ _id: id }))!;
    const s = d.sources[0] as InboxSlackSource;
    expect([id, s.messageTs, s.sourceMessages?.map(m => m.ts), s.toTs]).toEqual([id, [root], [root], root]);
    expect(d.pendingSignals?.map(x => x.kind)).toEqual(['deleted']);
    expect(d.aiBasis).toBeUndefined();
    const view = (await req<any>('GET', '/desk/items/' + id)).body;
    expect(view.messages.map((m: { text: string }) => m.text)).toEqual(['can you review this?']);
  }
  const g = (await InboxItems.findOne({ _id: G }))!;
  expect((g.sources[0] as InboxSlackSource).gabbarMessage).toBeUndefined();
  expect((await req<any>('GET', '/desk/items/' + G)).body.messages).toEqual([]);
  // a retry changes nothing
  expect((await edit({ channel: CH, channelType: 'channel', ts: ts(2), threadTs: root, deleted: 'true' })).body).toMatchObject({ threads: 0, items: 0 });
});

test('a Slack edit rewrites the stored text everywhere and signals the decision; an unchanged text is a no-op', async () => {
  const res = await edit({ channel: CH, channelType: 'channel', ts: root, threadTs: root, text: 'can you review this today?', deleted: 'false' });
  expect(res.body).toMatchObject({ threads: 1, items: 2 });
  expect((await SlackThreads.findOne({ _id: conv }))!.messages[0]).toMatchObject({ text: 'can you review this today?', edited: true });
  for (const id of [A, B]) {
    const d = (await InboxItems.findOne({ _id: id }))!;
    expect((d.sources[0] as InboxSlackSource).sourceMessages![0]!.text).toBe('can you review this today?');
    expect(d.pendingSignals?.map(x => x.kind)).toEqual(['edited']);
    expect(d.pendingSignals![0]!.text).toContain('can you review this today?');
  }
  expect((await edit({ channel: CH, channelType: 'channel', ts: root, threadTs: root, text: 'can you review this today?', deleted: 'false' })).body).toMatchObject({ threads: 0, items: 0 });
});

test('the edit route is local only and string-typed', async () => {
  const r = await api.request('/desk/gabbar/edit', { method: 'POST', headers: { 'x-forwarded-host': '', 'content-type': 'application/json' }, body: JSON.stringify({ channel: CH, ts: ts(2), deleted: 'true' }) });
  expect(r.status).toBe(403);
  expect((await edit({ channel: CH, ts: ts(2), deleted: true })).status).toBe(400);
  expect((await edit({ channel: CH, ts: 'nope', deleted: 'true' })).status).toBe(400);
  expect((await edit({ channel: CH, ts: ts(2), deleted: 'false' })).status).toBe(400); // an edit needs its text
  expect((await edit({ channel: CH, ts: ts(2), text: { $set: 1 }, deleted: 'false' })).status).toBe(400);
});
