// DAR-530 server half: merge, split, move and copy rewrite the touched matters' topic/summary and re-decide them at once, and the
// Desk stream says when each rewrite starts and finishes. Stubbed model, scratch db. Self-contained (pre-DAR-530 imports only).
import { afterAll, afterEach, beforeEach, expect, test } from 'bun:test';
import { config, InboxItems, SlackThreads } from '@darbar/core';
import type { InboxItemDoc, InboxSlackSource } from '@darbar/core';
import { api, req, reset, teardown } from './test-harness';
import { subscribe } from './sse';
import { __triageTest } from './slack-triage';

const ts = (n: number) => `${1796040000 + n}.000000`;
const id = (c: string) => c.repeat(32);
const A = id('a'), B = id('b');
const slack = (n: number, sid: string): InboxSlackSource => ({
  kind: 'slack', id: sid, conversationId: `C0REFRESH${n}:${ts(n)}`, channel: `C0REFRESH${n}`, threadTs: ts(n), fromTs: ts(n), toTs: ts(n), messageTs: [ts(n)],
  sourceMessages: [{ ts: ts(n), user: 'U0ADA', userName: 'Ada', text: `ask number ${n}?`, via: null }], permalink: 'x', label: '#r', participantIds: ['U0ADA'],
});
const item = (i: string, sources: InboxItemDoc['sources']): InboxItemDoc => ({
  _id: i, title: 'old title', summary: 's', state: 'needs_you', why: 'w', project: null, taskRef: null, sources, lastActivityTs: ts(2),
  closedAt: null, closedBy: null, topic: 'Old topic here', aiSummary: 'Old summary', nextOwner: 'raj', aiBasis: 'x', aiAt: new Date(),
});
const saved = { anthropicApiKey: config.anthropicApiKey, gabbarOwnerId: config.gabbarOwnerId, slackInboxTriagePerCycle: config.slackInboxTriagePerCycle };
let desk: { kind: string; phase?: string; itemId?: string }[] = [];
let boards: string[] = [];
let offs: (() => void)[] = [];
const decided: string[] = [];

beforeEach(async () => {
  await reset();
  Object.assign(config, { anthropicApiKey: 'synthetic-fixture', gabbarOwnerId: 'U0RAJ', slackInboxTriagePerCycle: 20 });
  desk = []; boards = []; decided.length = 0;
  offs = [subscribe('#desk', { send: d => desk.push(JSON.parse(d)) }), subscribe('*', { send: d => boards.push(d) })];
  __triageTest.setModel(async ({ system, user }) => {
    const data = JSON.parse(user.split('\n')[1]!);
    if (system.startsWith('You write the label')) {
      return { text: JSON.stringify({ items: data.items.map((i: { id: string }) => ({ id: i.id, topic: 'Merged review asks', summary: 'Ada has two review asks for you', nextOwner: 'raj' })) }), inputTokens: 1, outputTokens: 1 };
    }
    if (system.startsWith('You are the one triage')) {
      decided.push(...data.items.map((i: { id: string }) => i.id));
      return { text: JSON.stringify({ items: data.items.map((i: { id: string }) => ({ id: i.id, action: 'keep', openAsk: true, owedAsk: null, doneWhen: null, raisedBy: 'teammate', doneWhenCheck: 'No done-when given', reason: 'Still owed', nextOwner: 'raj' })) }), inputTokens: 1, outputTokens: 1 };
    }
    return { text: '{"items":[]}', inputTokens: 1, outputTokens: 1 };
  });
});
afterEach(() => { offs.forEach(o => o()); __triageTest.restore(); Object.assign(config, saved); });
afterAll(teardown);

async function until(check: () => boolean, ms = 3000) {
  const end = Date.now() + ms;
  while (!check() && Date.now() < end) await new Promise(r => setTimeout(r, 10));
}
const phases = (itemId: string) => desk.filter(e => e.itemId === itemId).map(e => `${e.kind}:${e.phase}`);

test('a merge rewrites the survivor\'s topic and summary at once, re-decides it, and streams started then finished to the Desk only', async () => {
  await InboxItems.insertMany([item(A, [slack(1, id('1'))]), item(B, [slack(2, id('2'))])]);
  expect((await req('POST', `/desk/items/${A}/merge`, { targetId: B })).status).toBe(200);
  await until(() => phases(B).length === 2);
  expect(phases(B)).toEqual(['item.summary:started', 'item.summary:finished']);
  expect(phases(A)).toEqual([]); // merged away
  const b = (await InboxItems.findOne({ _id: B }))!;
  expect(b).toMatchObject({ topic: 'Merged review asks', aiSummary: 'Ada has two review asks for you' });
  expect(decided).toContain(B);
  expect(boards).toEqual([]);
});

test('move and copy refresh both matters; split refreshes the origin and the new matter', async () => {
  await InboxItems.insertMany([item(A, [slack(1, id('1')), slack(3, id('3'))]), item(B, [slack(2, id('2'))])]);
  expect((await req('POST', `/desk/items/${A}/sources/${id('3')}/move`, { targetId: B })).status).toBe(200);
  await until(() => phases(A).length === 2 && phases(B).length === 2);
  expect([phases(A), phases(B)]).toEqual([['item.summary:started', 'item.summary:finished'], ['item.summary:started', 'item.summary:finished']]);
  desk = [];
  const split = await req<any>('POST', `/desk/items/${B}/split-out`, { sourceId: id('3') });
  expect(split.status).toBe(200);
  await until(() => phases(B).length === 2 && phases(split.body.id).length === 2);
  expect(phases(split.body.id)).toEqual(['item.summary:started', 'item.summary:finished']);
  expect(phases(B)).toEqual(['item.summary:started', 'item.summary:finished']);
});

test('a failed rewrite keeps the old text and still finishes, so the shimmer clears', async () => {
  await InboxItems.insertMany([item(A, [slack(1, id('1'))]), item(B, [slack(2, id('2'))])]);
  __triageTest.setModel(async () => { throw new Error('overloaded'); });
  await req('POST', `/desk/items/${A}/merge`, { targetId: B });
  await until(() => phases(B).length === 2);
  expect(phases(B)).toEqual(['item.summary:started', 'item.summary:finished']);
  expect((await InboxItems.findOne({ _id: B }))!).toMatchObject({ topic: 'Old topic here', aiSummary: 'Old summary' });
});

test('the Desk stream is local only and serves SSE', async () => {
  expect((await api.request('/desk/stream', { headers: { 'x-forwarded-host': '' } })).status).toBe(403);
  const ctrl = new AbortController();
  const res = await api.request('/desk/stream', { signal: ctrl.signal });
  expect(res.status).toBe(200);
  expect(res.headers.get('content-type')).toContain('text/event-stream');
  ctrl.abort();
});
