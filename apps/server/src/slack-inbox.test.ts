// DAR-436: the inbox's derived ticket state, and the sync paths against a fake Slack + scratch db.
import { afterAll, afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { reset, teardown } from './test-harness';
import { config, SlackThreads, SlackInboxCursors, SlackInboxMeta } from '@darbar/core';
import type { SlackInboxCursor, SlackInboxMessage, SlackThreadDoc } from '@darbar/core';
import { __test, clip, configureSlackInbox, patchTicket, slackInboxStatus, syncOnce, ticketState } from './slack-inbox';

const msg = (ts: string, via: SlackInboxMessage['via']): SlackInboxMessage => ({ ts, user: 'U1', userName: 'x', text: 't', via });

test('someone else spoke last: needs_reply', () => {
  expect(ticketState({ messages: [msg('1.0', 'raj'), msg('2.0', null)], lastTs: '2.0', closedAtTs: null })).toBe('needs_reply');
});

test('raj or gabbar spoke last: waiting', () => {
  expect(ticketState({ messages: [msg('1.0', null), msg('2.0', 'raj')], lastTs: '2.0', closedAtTs: null })).toBe('waiting');
  expect(ticketState({ messages: [msg('1.0', null), msg('2.0', 'gabbar')], lastTs: '2.0', closedAtTs: null })).toBe('waiting');
});

test('closed at or after the last message: done; a newer message reopens it', () => {
  expect(ticketState({ messages: [msg('2.0', null)], lastTs: '2.0', closedAtTs: '2.0' })).toBe('done');
  expect(ticketState({ messages: [msg('2.0', null), msg('10.0', null)], lastTs: '10.0', closedAtTs: '2.0' })).toBe('needs_reply');
});

test('clip cuts on a word, never inside a <…> token, and marks the cut', () => {
  expect(clip('short')).toBe('short');
  expect(clip('aaaa bbbb cccc', 11)).toBe('aaaa bbbb…');
  expect(clip('see <https://example.com/a/long/path|label>', 20)).toBe('see…');
});

// ---------- fake Slack ----------
const OWNER = 'UOWNER';
const OTHER = 'UOTHER';
const API = 'http://slack.fake/api';
type M = Record<string, unknown> & { ts: string };
const fake = {
  history: new Map<string, M[]>(), // channel -> top-level messages
  replies: new Map<string, M[]>(), // `${channel}:${ts}` -> parent first, then replies
  search: [] as (M & { channel: { id: string; name: string } })[],
  historyPage: 2,
  repliesPage: 200,
  calls: [] as { method: string; p: URLSearchParams }[],
  fail: new Map<string, string>(), // `${channel}:${ts}` -> Slack error for conversations.replies
};
const ok = (body: Record<string, unknown>) => new Response(JSON.stringify({ ok: true, ...body }), { headers: { 'content-type': 'application/json' } });
const page = <T,>(all: T[], p: URLSearchParams, size: number, key = 'messages') => {
  const off = Number(p.get('cursor') || 0);
  const slice = all.slice(off, off + size);
  const more = off + size < all.length;
  return ok({ [key]: slice, has_more: more, response_metadata: { next_cursor: more ? String(off + size) : '' } });
};
const dayStart = (d: string) => Date.parse(`${d}T00:00:00Z`) / 1000 + 86_400; // after:<d> means from the next day

function serve(method: string, p: URLSearchParams): Response {
  const n = (k: string) => (p.get(k) ? Number(p.get(k)) : null);
  if (method === 'conversations.history') {
    const lo = n('oldest') ?? 0, hi = n('latest') ?? Infinity;
    const all = (fake.history.get(p.get('channel')!) ?? []).filter((m) => Number(m.ts) > lo && Number(m.ts) < hi).sort((a, b) => Number(b.ts) - Number(a.ts));
    return page(all, p, fake.historyPage);
  }
  if (method === 'conversations.replies') {
    const key = `${p.get('channel')}:${p.get('ts')}`;
    const err = fake.fail.get(key);
    if (err) return new Response(JSON.stringify({ ok: false, error: err }));
    const [parent, ...rest] = fake.replies.get(key) ?? [];
    if (!parent) return new Response(JSON.stringify({ ok: false, error: 'thread_not_found' }));
    const lo = n('oldest') ?? 0;
    return page([parent, ...rest.filter((m) => Number(m.ts) > lo)], p, fake.repliesPage);
  }
  if (method === 'search.messages') {
    const q = p.get('query')!;
    const after = dayStart(q.match(/after:(\S+)/)![1]!);
    const dir = p.get('sort_dir') === 'asc' ? 1 : -1;
    const all = fake.search.filter((m) => Number(m.ts) >= after).sort((a, b) => dir * (Number(a.ts) - Number(b.ts)));
    const count = Number(p.get('count')), pg = Number(p.get('page'));
    return ok({ messages: { matches: all.slice((pg - 1) * count, pg * count), paging: { pages: Math.max(1, Math.ceil(all.length / count)) } } });
  }
  if (method === 'users.conversations') return ok({ channels: p.get('types') === 'im' ? [...fake.history.keys()].map((id) => ({ id, user: OTHER })) : [] });
  throw new Error(`fake slack: unexpected ${method}`);
}

const realFetch = globalThis.fetch;
const saved = { base: config.slackApiBase, rate: config.slackInboxCallsPerMin, bot: config.slackBotToken, pr: config.gabbarPRReviewChannelId, poll: config.slackInboxPollMs };
beforeEach(async () => {
  await reset();
  __test.reset();
  __test.setIdentity(OWNER);
  __test.beginCycle(Infinity);
  Object.assign(config, { slackApiBase: API, slackInboxCallsPerMin: 1_000_000, slackBotToken: '', gabbarPRReviewChannelId: '' });
  Object.assign(fake, { history: new Map(), replies: new Map(), search: [], historyPage: 2, repliesPage: 200, calls: [], fail: new Map() });
  configureSlackInbox({ feedbackBySlack: async () => null, trackedThreads: async () => [] });
  globalThis.fetch = (async (input: string | URL | Request) => {
    const u = new URL(String(input));
    if (!u.href.startsWith(API)) throw new Error(`fake slack: refused ${u.origin}`); // nothing leaves the process
    const method = u.pathname.split('/').pop()!;
    fake.calls.push({ method, p: u.searchParams });
    return serve(method, u.searchParams);
  }) as typeof fetch;
});
afterEach(() => { globalThis.fetch = realFetch; });
afterAll(async () => {
  Object.assign(config, { slackApiBase: saved.base, slackInboxCallsPerMin: saved.rate, slackBotToken: saved.bot, gabbarPRReviewChannelId: saved.pr, slackInboxPollMs: saved.poll });
  __test.reset();
  await teardown();
});

const base = Math.floor(Date.now() / 1000) - 3 * 86_400; // inside the backfill window
const ts = (n: number) => (base + n).toFixed(6);
const cursorDoc = (id: string, over: Partial<SlackInboxCursor> = {}): SlackInboxCursor =>
  ({ _id: id, kind: 'im', name: 'dm', dmUser: OTHER, latestTs: null, lastPolledAt: null, scanned: false, member: true, ...over });
async function poll(id: string) {
  const c = (await SlackInboxCursors.findOne({ _id: id }))!;
  await __test.pollConversation(c);
  return (await SlackInboxCursors.findOne({ _id: id }))!;
}
const calls = (method: string) => fake.calls.filter((c) => c.method === method);

describe('DM history cursor (finding 2)', () => {
  test('the watermark is the newest top-level ts read, never a reply ts', async () => {
    const D = 'D0FAKE01';
    fake.history.set(D, [{ ts: ts(100), user: OTHER, text: 'parent', thread_ts: ts(100), reply_count: 1, latest_reply: ts(200) }]);
    fake.replies.set(`${D}:${ts(100)}`, [{ ts: ts(100), user: OTHER, text: 'parent', reply_count: 1 }, { ts: ts(200), user: OTHER, text: 'reply', thread_ts: ts(100) }]);
    await SlackInboxCursors.insertOne(cursorDoc(D));
    let c = await poll(D);
    expect(c.latestTs).toBe(ts(100));
    expect(c.scanned).toBe(true);
    // a top-level message between the parent and its reply becomes visible later
    fake.history.get(D)!.push({ ts: ts(150), user: OTHER, text: 'between' });
    c = await poll(D);
    const dm = (await SlackThreads.findOne({ _id: `${D}:dm` }))!;
    expect(dm.messages.map((m) => m.ts)).toEqual([ts(100), ts(150)]);
    expect(c.latestTs).toBe(ts(150));
  });

  test('a capped pass keeps the watermark and resumes below the oldest message it read', async () => {
    const D = 'D0FAKE02';
    fake.history.set(D, Array.from({ length: 7 }, (_, i) => ({ ts: ts(10 + i), user: OTHER, text: `m${i}` })));
    await SlackInboxCursors.insertOne(cursorDoc(D));
    let c = await poll(D); // 3 pages of 2: the 6 newest
    expect(c.scanned).toBe(false);
    expect(c.latestTs).toBeNull();
    expect(c.passFloor).toBe(ts(11));
    expect(c.passTop).toBe(ts(16));
    c = await poll(D);
    expect(calls('conversations.history').at(-1)!.p.get('latest')).toBe(ts(11));
    expect(c.scanned).toBe(true);
    expect(c.latestTs).toBe(ts(16));
    expect(c.passFloor).toBeNull();
    const dm = (await SlackThreads.findOne({ _id: `${D}:dm` }))!;
    expect(dm.messages).toHaveLength(7);
    expect(dm.messageCount).toBe(7);
  });
});

describe('incremental search (finding 3)', () => {
  test('a 301-hit backlog never moves the watermark past unread hits, then drains in order', async () => {
    const C = 'C0FAKE01';
    const day = Math.floor(Date.now() / 86_400_000) * 86_400 + 60; // today, UTC
    const hit = (i: number) => ({ ts: (day + i).toFixed(6), user: OWNER, text: `h${i}`, channel: { id: C, name: 'chan' } });
    fake.search = Array.from({ length: 301 }, (_, i) => hit(i + 1));
    for (const h of fake.search) fake.replies.set(`${C}:${h.ts}`, [{ ts: h.ts, user: OWNER, text: String(h.text) }]);
    const meta = { page: 1, backfilled: true, high: day };
    for (const key of ['from', 'to', 'mention']) await SlackInboxMeta.insertOne({ _id: `search:${key}`, value: JSON.stringify(key === 'from' ? meta : { ...meta, high: day + 10_000 }) });
    const cur = async () => JSON.parse((await SlackInboxMeta.findOne({ _id: 'search:from' }))!.value);

    await __test.searchDiscover(() => Infinity, new Map());
    expect((await cur()).high).toBe(day); // 3 pages read, hit 1 unread: nothing handled yet
    expect((await cur()).backfilled).toBe(false);
    for (let i = 0; i < 3 && !(await cur()).backfilled; i++) await __test.searchDiscover(() => Infinity, new Map());
    expect((await cur()).backfilled).toBe(true);
    expect((await cur()).high).toBe(day + 301);
    expect(await SlackThreads.countDocuments({ channel: C })).toBe(301);
    expect(await SlackThreads.findOne({ _id: `${C}:${hit(1).ts}` })).not.toBeNull();
  });
});

describe('reply refresh (findings 1 and 4)', () => {
  const C = 'C0FAKE02';
  const conv = { id: C, kind: 'channel' as const, name: '#chan' };
  const P = ts(0);
  const thread = (n: number) => [
    { ts: P, user: OWNER, text: 'parent', reply_count: n - 1 },
    ...Array.from({ length: n - 1 }, (_, i) => ({ ts: ts(i + 1), user: i % 2 ? OWNER : OTHER, text: `r${i + 1}`, thread_ts: P })),
  ];

  test('a done 600-message thread reopens on a new inbound reply, reading only what is newer', async () => {
    fake.replies.set(`${C}:${P}`, thread(600));
    await __test.refreshThread(conv, P, null);
    const first = (await SlackThreads.findOne({ _id: `${C}:${P}` }))!;
    expect(first.lastTs).toBe(ts(599));
    expect(first.messageCount).toBe(600);
    await patchTicket(first._id, { done: 'true' });
    fake.replies.get(`${C}:${P}`)!.push({ ts: ts(600), user: OTHER, text: 'new', thread_ts: P });
    fake.replies.get(`${C}:${P}`)![0]!.reply_count = 600;
    fake.calls = [];
    __test.beginCycle(Infinity);
    await __test.refreshThread(conv, P, (await SlackThreads.findOne({ _id: `${C}:${P}` }))!);
    const t = (await SlackThreads.findOne({ _id: `${C}:${P}` }))!;
    expect(calls('conversations.replies')).toHaveLength(1);
    expect(calls('conversations.replies')[0]!.p.get('oldest')).toBe(ts(599));
    expect(t.lastTs).toBe(ts(600));
    expect(t.messageCount).toBe(601);
    expect(t.title).toBe('parent');
    expect(ticketState(t)).toBe('needs_reply');
  });

  test('a refresh the budget cuts short carries over from where it stopped', async () => {
    fake.replies.set(`${C}:${P}`, thread(601));
    __test.beginCycle(2);
    await __test.refreshThread(conv, P, null);
    let t = (await SlackThreads.findOne({ _id: `${C}:${P}` }))!;
    expect(t.lastTs).toBe(ts(399)); // two pages of 200 including the parent
    expect(t.checkedAt.getTime()).toBe(0); // first in the next rotation
    __test.beginCycle(Infinity);
    await __test.refreshThread(conv, P, t);
    t = (await SlackThreads.findOne({ _id: `${C}:${P}` }))!;
    expect(t.lastTs).toBe(ts(600));
    expect(t.messageCount).toBe(601);
    expect(t.checkedAt.getTime()).toBeGreaterThan(0);
  });

  test('a deleted thread is parked instead of failing the refresh', async () => {
    fake.replies.set(`${C}:${P}`, thread(3));
    await __test.refreshThread(conv, P, null);
    fake.fail.set(`${C}:${P}`, 'thread_not_found');
    __test.beginCycle(Infinity);
    await __test.refreshThread(conv, P, (await SlackThreads.findOne({ _id: `${C}:${P}` }))!);
    expect((await SlackThreads.findOne({ _id: `${C}:${P}` }))!.gone).toBe(true);
  });
});

describe('manual project vs a concurrent sync (finding 5)', () => {
  const C = 'C0FAKE03';
  const conv = { id: C, kind: 'channel' as const, name: '#chan' };
  const T = ts(5);
  const seed = (over: Partial<SlackThreadDoc> = {}) => SlackThreads.insertOne({
    _id: `${C}:${T}`, channel: C, channelKind: 'channel', channelName: '#chan', threadTs: T, title: 't', participants: [], messages: [msg(T, null)],
    messageCount: 1, lastTs: T, lastInboundTs: T, lastOutboundTs: null, reason: 'participant', closedAtTs: null, closedAt: null,
    project: null, projectSource: null, taskRef: null, feedbackRef: null, checkedAt: new Date(), createdAt: new Date(), updatedAt: new Date(), ...over,
  });
  // the sync's feedback lookup parks until the test lets it go
  function pausedFeedback() {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    let entered!: () => void;
    const inside = new Promise<void>((r) => { entered = r; });
    configureSlackInbox({ feedbackBySlack: async () => { entered(); await gate; return { shortId: 'FB-1', projectPrefix: 'AUTO' }; }, trackedThreads: async () => [] });
    return { release, inside };
  }

  test('a manual choice landing mid-sync wins over feedback attribution', async () => {
    await seed();
    const { release, inside } = pausedFeedback();
    const existing = (await SlackThreads.findOne({ _id: `${C}:${T}` }))!;
    const sync = __test.writeTicket(conv, T, [msg(T, null), msg(ts(6), null)], 'participant', existing);
    await inside;
    await SlackThreads.updateOne({ _id: `${C}:${T}` }, { $set: { project: 'MINE', projectSource: 'manual' } }); // what a PATCH writes
    release();
    await sync;
    const t = (await SlackThreads.findOne({ _id: `${C}:${T}` }))!;
    expect(t.project).toBe('MINE');
    expect(t.projectSource).toBe('manual');
    expect(t.lastTs).toBe(ts(6)); // the rest of the sync still landed
    expect(t.feedbackRef).toBe('FB-1');
  });

  test('without a manual choice, feedback attributes the project', async () => {
    await seed();
    const { release } = pausedFeedback();
    release();
    await __test.writeTicket(conv, T, [msg(T, null)], 'participant', (await SlackThreads.findOne({ _id: `${C}:${T}` }))!);
    const t = (await SlackThreads.findOne({ _id: `${C}:${T}` }))!;
    expect([t.project, t.projectSource]).toEqual(['AUTO', 'feedback']);
  });

  test('clearing the project returns the ticket to automatic attribution', async () => {
    await seed({ project: 'MINE', projectSource: 'manual' });
    const r = await patchTicket(`${C}:${T}`, { project: null });
    expect(r.status).toBe(200);
    const t = (await SlackThreads.findOne({ _id: `${C}:${T}` }))!;
    expect([t.project, t.projectSource]).toEqual([null, null]);
  });
});

describe('low rate ceiling (finding 6)', () => {
  test('five calls a minute still polls an unscanned DM and does not report the backfill done early', async () => {
    Object.assign(config, { slackInboxCallsPerMin: 5, slackInboxPollMs: 60_000 });
    for (const D of ['D0FAKE10', 'D0FAKE11']) fake.history.set(D, [{ ts: ts(1), user: OTHER, text: 'hi' }]);
    await syncOnce(); // 4 list calls leave 1 of 5
    expect(calls('conversations.history')).toHaveLength(1);
    expect(await SlackInboxCursors.countDocuments({ scanned: true })).toBe(1);
    expect(slackInboxStatus().backfillComplete).toBe(false);
    __test.reset(); // a minute later: the call window is empty again and the list is re-read
    await syncOnce();
    expect(await SlackInboxCursors.countDocuments({ scanned: true })).toBe(2);
    expect(slackInboxStatus().backfillComplete).toBe(true);
  });
});
