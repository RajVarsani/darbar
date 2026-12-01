import { afterAll, afterEach, beforeEach, expect, spyOn, test } from 'bun:test';
import { config, InboxItems, SlackThreads } from '@darbar/core';
import type { InboxGithubSource, InboxItemDoc, InboxSlackSource, SlackThreadDoc } from '@darbar/core';
import { api, req, reset, stubTriage, teardown } from './test-harness';
import { itemTriagePass } from './inbox-item-triage';
import { __triageTest } from './slack-triage';
import { __slackSendTest } from './slack-send';

const OWNER = 'U0RAJ', CH = 'C0XFER0001';
const root = '1796040000.000000';
const ts = (n: number) => `${1796040000 + n}.000000`;
const id = (c: string) => c.repeat(32);
const A = id('a'), B = id('b'), C = id('c');
const saved = { anthropicApiKey: config.anthropicApiKey, gabbarOwnerId: config.gabbarOwnerId, deskSlackSend: config.deskSlackSend, slackUserToken: config.slackUserToken };
const SID: Record<string, string> = { ts: id('1'), b: id('2'), c: id('3'), other: id('4'), solo: id('5'), bsrc: id('8') };
const thread = (messageTs: string[], idOverride = 'ts'): InboxSlackSource => ({ kind: 'slack', id: SID[idOverride]!, conversationId: `${CH}:${root}`, channel: CH, threadTs: root,
  fromTs: messageTs[0]!, toTs: messageTs.at(-1)!, messageTs, permalink: 'x', label: '#xfer', participantIds: [] });
const pr: InboxGithubSource = { kind: 'github', id: id('6'), repo: 'acme/worker', prNumber: 415, permalink: 'https://github.com/acme/worker/pull/415', label: 'worker#415', prState: 'open' };
const item = (i: string, sources: InboxItemDoc['sources'], over: Partial<InboxItemDoc> = {}): InboxItemDoc => ({
  _id: i, title: 't', summary: 's', state: 'waiting', why: '', project: null, taskRef: null, sources, lastActivityTs: ts(2), closedAt: null, closedBy: null, ...over });
const cache = (n = 2): SlackThreadDoc => ({ _id: `${CH}:${root}`, channel: CH, channelKind: 'channel', channelName: '#xfer', threadTs: root, title: 't', participants: [{ id: 'U0ADA', name: 'Ada' }],
  messages: Array.from({ length: n }, (_, k) => ({ ts: ts(k + 1), user: 'U0ADA', userName: 'Ada', text: k === 1 ? 'Can you review this please?' : 'first', via: null })), messageCount: n, lastTs: ts(n),
  lastInboundTs: ts(n), lastOutboundTs: null, reason: 'participant', closedAt: null, closedAtTs: null, project: null, projectSource: null, taskRef: null, feedbackRef: null,
  itemTriage: { through: ts(n) }, checkedAt: new Date(), createdAt: new Date(), updatedAt: new Date() });
const post = (path: string, body: unknown) => req<any>('POST', path, body);
const doc = async (i: string) => (await InboxItems.findOne({ _id: i }))!;

beforeEach(async () => {
  await reset();
  __triageTest.reset();
  Object.assign(config, { anthropicApiKey: 'synthetic', gabbarOwnerId: OWNER });
});
afterEach(() => { __triageTest.restore(); __slackSendTest.setSlack(null); Object.assign(config, saved); });
afterAll(teardown);

test('move: the source leaves item A, lands on item B under its own id, and A keeps at least one source', async () => {
  await InboxItems.insertMany([item(A, [thread([ts(1), ts(2)]), pr]), item(B, [thread([ts(9)], 'other')].map(s => ({ ...s, conversationId: 'C0OTHER001:1.000000', channel: 'C0OTHER001' })))]);
  const log = spyOn(console, 'log').mockImplementation(() => {});
  expect((await post(`/desk/items/${A}/sources/${id('0')}/move`, {})).status).toBe(400);
  const ok = await post(`/desk/items/${A}/sources/${id('6')}/move`, { targetId: B });
  const lines = log.mock.calls.map(c => String(c[0])).filter(l => l.startsWith('audit desk-source'));
  log.mockRestore();
  expect(ok.status).toBe(200);
  expect(ok.body).toEqual({ mode: 'move', itemId: A, targetId: B, sourceId: id('6'), folded: false });
  expect((await doc(A)).sources.map(s => s.kind)).toEqual(['slack']);
  expect((await doc(B)).sources.map(s => s.kind)).toEqual(['slack', 'github']);
  expect(lines).toHaveLength(1);
  expect(lines[0]).toContain('"kind":"move"');
  // the last source stays
  const last = await post(`/desk/items/${A}/sources/${(await doc(A)).sources[0]!.id}/move`, { targetId: B });
  expect(last).toMatchObject({ status: 400, body: { error: 'An item needs at least one source' } });
});

test('copy: item A keeps the source, item B gets the same thread with its messages; a retry changes nothing', async () => {
  await SlackThreads.insertOne(cache());
  await InboxItems.insertMany([item(A, [thread([ts(1), ts(2)])]), item(B, [pr])]);
  const ok = await post(`/desk/items/${A}/sources/${thread([ts(1)]).id}/copy`, { targetId: B });
  expect(ok.status).toBe(200);
  expect(ok.body).toMatchObject({ mode: 'copy', itemId: A, targetId: B });
  expect(ok.body.sourceId).not.toBe(thread([ts(1)]).id);
  expect((await doc(A)).sources).toHaveLength(1);
  const b = await doc(B);
  expect(b.sources.map(s => s.kind)).toEqual(['github', 'slack']);
  expect((b.sources[1] as InboxSlackSource).messageTs).toEqual([ts(1), ts(2)]);
  const view = (await req<any>('GET', '/desk/items/' + B)).body;
  expect(view.messages.map((m: { ts: string }) => m.ts)).toEqual([ts(1), ts(2)]);
  const again = await post(`/desk/items/${A}/sources/${thread([ts(1)]).id}/copy`, { targetId: B });
  expect(again.body.sourceId).toBe(ok.body.sourceId);
  expect((await doc(B)).sources).toHaveLength(2);
});

test('moving or copying a thread onto an item that already holds it folds into that source', async () => {
  await InboxItems.insertMany([item(A, [thread([ts(1)]), pr]), item(B, [thread([ts(2)], 'bsrc')])]);
  const res = await post(`/desk/items/${A}/sources/${thread([ts(1)]).id}/move`, { targetId: B });
  expect(res.body.sourceId).toBe(id('8'));
  const b = (await doc(B)).sources as InboxSlackSource[];
  expect(b).toHaveLength(1);
  expect(b[0]).toMatchObject({ id: id('8'), messageTs: [ts(1), ts(2)] });
});

test('undo of a copy removes only a copied source, never the last one', async () => {
  await InboxItems.insertMany([item(A, [thread([ts(1)])]), item(B, [pr])]);
  const copied = (await post(`/desk/items/${A}/sources/${thread([ts(1)]).id}/copy`, { targetId: B })).body.sourceId as string;
  expect((await req('DELETE', `/desk/items/${B}/sources/${id('7')}`)).status).toBe(404);
  const removed = await req<any>('DELETE', `/desk/items/${B}/sources/${copied}`);
  expect(removed.status).toBe(200);
  expect((await doc(B)).sources.map(s => s.kind)).toEqual(['github']);
  expect((await doc(A)).sources).toHaveLength(1);
  // a source only this item holds is not removable (move it instead), and an item keeps its last source
  await InboxItems.updateOne({ _id: B }, { $push: { sources: { ...thread([ts(5)], 'solo'), conversationId: 'C0SOLO0001:9.000000', channel: 'C0SOLO0001' } as never } });
  expect((await req('DELETE', `/desk/items/${B}/sources/${thread([ts(5)], 'solo').id}`)).status).toBe(409);
  expect((await req('DELETE', `/desk/items/${A}/sources/${thread([ts(1)]).id}`)).status).toBe(400);
});

test('validation: ids and the string-typed body, both items must exist and differ, local only', async () => {
  await InboxItems.insertMany([item(A, [thread([ts(1)]), pr]), item(B, [pr]), item(C, [pr], { mergedInto: A })]);
  const path = `/desk/items/${A}/sources/${thread([ts(1)]).id}/move`;
  expect((await post(path, { targetId: 5 })).status).toBe(400);
  expect((await post(path, { targetId: 'nope' })).status).toBe(400);
  expect((await post(path, {})).status).toBe(400);
  expect((await post(path, { targetId: A })).status).toBe(400);
  expect((await post(path, { targetId: id('d') })).status).toBe(404);
  expect((await post(`/desk/items/${id('d')}/sources/${thread([ts(1)]).id}/move`, { targetId: B })).status).toBe(404);
  expect((await post(`/desk/items/${A}/sources/${id('e')}/copy`, { targetId: B })).status).toBe(404);
  expect((await post(`/desk/items/${A}/sources/nope/copy`, { targetId: B })).status).toBe(400);
  for (const headers of [{ 'x-forwarded-host': 'x.example.com' }, { 'x-forwarded-host': '' }]) {
    expect((await api.request(path, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ targetId: B }) })).status).toBe(403);
    expect((await api.request(`/desk/items/${B}/sources/${id('1')}`, { method: 'DELETE', headers })).status).toBe(403);
  }
  expect((await doc(A)).sources).toHaveLength(2);
});

test('multi-owner: a new message in a thread held by several items joins all of them and the decision rules on each', async () => {
  await InboxItems.insertMany([
    item(A, [thread([ts(1)])], { state: 'done', closedBy: 'owner', closedAtTs: ts(1) }),
    item(B, [thread([ts(1)], 'b')], { state: 'waiting' }),
    item(C, [thread([ts(1)], 'c')], { state: 'needs_you' }),
  ]);
  await SlackThreads.insertOne({ ...cache(2), itemTriage: { through: ts(1) } });
  stubTriage(() => [{ messages: [1], action: 'new', itemId: null, title: 'Review worker', summary: 'Ada wants a review', state: 'needs_you', why: 'You owe a review', project: null, taskRef: null }],
    () => ({ action: 'needs_routing', openAsk: true, reason: 'Ada asks for a review', nextOwner: 'raj', owedAsk: 'Can you review this please?' }));
  await itemTriagePass(OWNER, '0');
  expect(await InboxItems.countDocuments({})).toBe(3);
  for (const i of [A, B, C]) {
    const d = await doc(i);
    expect([i === A ? 'A' : i === B ? 'B' : 'C', d.state, (d.sources[0] as InboxSlackSource).messageTs]).toEqual([i === A ? 'A' : i === B ? 'B' : 'C', 'needs_routing' === d.state ? 'needs_routing' : d.state, [ts(1), ts(2)]]);
    expect(d.sources).toHaveLength(1);
    expect(d.lastActivityTs).toBe(ts(2));
  }
  expect((await doc(A)).state).toBe('needs_routing');
  expect((await doc(B)).state).toBe('needs_routing');
  expect((await doc(C)).state).toBe('needs_routing');
});

test('multi-owner: a Gabbar message and Raj\'s Desk reply reach every item that holds the thread', async () => {
  await SlackThreads.insertOne(cache(2));
  await InboxItems.insertMany([item(A, [thread([ts(1), ts(2)])], { state: 'done', closedBy: 'owner' }), item(B, [thread([ts(1), ts(2)], 'b')], { state: 'waiting' })]);
  const g = await post('/desk/gabbar', { channel: CH, channelType: 'channel', ts: ts(3), threadTs: root, senderId: 'U0ADA', senderName: 'Ada', text: 'any update?' });
  expect(g.status).toBe(200);
  for (const i of [A, B]) {
    const d = await doc(i);
    expect([i, d.state, (d.sources[0] as InboxSlackSource).messageTs, d.pendingSignals!.map(x => x.kind)]).toEqual([i, i === A ? 'done' : 'waiting', [ts(1), ts(2), ts(3)], ['gabbar']]);
  }
  stubTriage(null, () => ({ action: 'needs_routing', openAsk: true, reason: 'Ada wants an update', nextOwner: 'raj', owedAsk: 'any update?' }));
  await itemTriagePass(OWNER, '0');
  for (const i of [A, B]) expect((await doc(i)).state).toBe('needs_routing');
  config.deskSlackSend = true;
  config.slackUserToken = 'synthetic';
  __slackSendTest.setSlack(async () => ({ ok: true, ts: ts(9), message: { user: OWNER } }));
  const H = { 'content-type': 'application/json', origin: `http://127.0.0.1:${config.port}`, 'sec-fetch-site': 'same-origin', 'x-darbar-intent': 'raj-send' };
  const r = await api.request('/desk/slack/reply', { method: 'POST', headers: H, body: JSON.stringify({ itemId: A, sourceKey: `slack:${CH}:${root}`, text: 'on it' }) });
  expect(r.status).toBe(200);
  for (const i of [A, B]) expect(((await doc(i)).sources[0] as InboxSlackSource).messageTs).toContain(ts(9));
});

test('DAR-536 #1: a copy that folds into a thread the target already held is flagged and its undo cannot delete the target\'s own thread', async () => {
  await InboxItems.insertMany([item(A, [thread([ts(1)])]), item(B, [thread([ts(2)], 'bsrc'), pr])]);
  const res = await post(`/desk/items/${A}/sources/${thread([ts(1)]).id}/copy`, { targetId: B });
  expect(res.status).toBe(200);
  expect(res.body).toMatchObject({ mode: 'copy', sourceId: id('8'), folded: true });
  const undo = await req<any>('DELETE', `/desk/items/${B}/sources/${id('8')}`);
  expect(undo.status).toBe(409);
  expect((await doc(B)).sources.map(s => s.id)).toEqual([id('8'), id('6')]);
  // a real copy is not folded and its undo still works
  await InboxItems.insertOne(item(C, [pr]));
  const fresh = await post(`/desk/items/${A}/sources/${thread([ts(1)]).id}/copy`, { targetId: C });
  expect(fresh.body.folded).toBe(false);
  expect((await req('DELETE', `/desk/items/${C}/sources/${fresh.body.sourceId}`)).status).toBe(200);
});

test('DAR-536 #2: a PR source moved away is not re-added by mention sync on later joins, until Raj moves it back', async () => {
  const link = 'please review https://github.com/acme/worker/pull/415';
  await SlackThreads.insertOne({ ...cache(1), messages: [{ ts: ts(1), user: 'U0ADA', userName: 'Ada', text: link, via: null }], messageCount: 1, lastTs: ts(1) });
  await InboxItems.insertMany([item(A, [thread([ts(1)]), pr]), item(B, [{ ...thread([ts(9)], 'other'), conversationId: 'C0OTHER001:1.000000', channel: 'C0OTHER001' }])]);
  expect((await post(`/desk/items/${A}/sources/${pr.id}/move`, { targetId: B })).status).toBe(200);
  const gabbar = (n: number) => post('/desk/gabbar', { channel: CH, channelType: 'channel', ts: ts(n), threadTs: root, senderId: 'U0ADA', senderName: 'Ada', text: 'any update? ' + link });
  expect((await gabbar(3)).status).toBe(200);
  expect((await doc(A)).sources.map(s => s.kind)).toEqual(['slack']);
  expect((await doc(B)).sources.map(s => s.kind)).toEqual(['slack', 'github']);
  // moved back by hand: the suppression clears and it stays through the next join
  expect((await post(`/desk/items/${B}/sources/${pr.id}/move`, { targetId: A })).status).toBe(200);
  expect((await gabbar(4)).status).toBe(200);
  expect((await doc(A)).sources.map(s => s.kind)).toEqual(['slack', 'github']);
});
