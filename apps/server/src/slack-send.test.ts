import { afterAll, afterEach, beforeEach, expect, spyOn, test } from 'bun:test';
import { config, InboxItems, SlackThreads } from '@darbar/core';
import type { InboxItemDoc, InboxSlackSource, SlackThreadDoc } from '@darbar/core';
import { api, reset, teardown } from './test-harness';
import { __slackSendTest, toggleReaction } from './slack-send';

const OWNER = 'U0RAJ';
const CH = 'C0SEND0001', DM = 'D0SEND0001';
const root = '1796040000.000000';
const ts = (n: number) => `${1796040000 + n}.000000`;
const ITEM = 'a'.repeat(32), OTHER = 'b'.repeat(32);
const saved = { slackUserToken: config.slackUserToken, gabbarOwnerId: config.gabbarOwnerId, deskSlackSend: config.deskSlackSend };
const KEY = `slack:${CH}:${root}`;
const slackSrc = (channel: string, conv: string, threadTs: string | null, tss: string[]): InboxSlackSource => ({
  kind: 'slack', id: 's' + conv.length + tss[0], conversationId: conv, channel, threadTs, fromTs: tss[0]!, toTs: tss.at(-1)!, messageTs: tss,
  permalink: 'https://x', label: '#send', participantIds: ['U0OTHER'],
});
const item = (id: string, sources: InboxItemDoc['sources']): InboxItemDoc => ({
  _id: id, title: 't', summary: 's', state: 'needs_you', why: '', project: null, taskRef: null, sources, lastActivityTs: ts(1), closedAt: null, closedBy: null,
});
const cache = (id: string, channel: string, threadTs: string | null, texts: string[]): SlackThreadDoc => ({
  _id: id, channel, channelKind: threadTs ? 'channel' : 'im', channelName: '#send', threadTs, title: 't', participants: [{ id: 'U0OTHER', name: 'Ada' }],
  messages: texts.map((text, i) => ({ ts: ts(i + 1), user: 'U0OTHER', userName: 'Ada', text, via: null })), messageCount: texts.length,
  lastTs: ts(texts.length), lastInboundTs: ts(texts.length), lastOutboundTs: null, reason: 'participant', closedAt: null, closedAtTs: null,
  project: null, projectSource: null, taskRef: null, feedbackRef: null, itemTriage: { through: ts(texts.length) },
  checkedAt: new Date(), createdAt: new Date(), updatedAt: new Date(),
});
let slackCalls: { method: string; body: Record<string, unknown> }[] = [];
const stubSlack = (fn: (method: string) => Record<string, unknown> = m => m === 'chat.postMessage' ? { ok: true, ts: ts(9), message: { user: OWNER } } : { ok: true }) =>
  __slackSendTest.setSlack(async (method, body) => { slackCalls.push({ method, body }); return fn(method) as never; });
const GOOD = { 'content-type': 'application/json', origin: `http://127.0.0.1:${config.port}`, 'sec-fetch-site': 'same-origin', 'x-darbar-intent': 'raj-send' };
const send = (path: string, body: unknown, headers: Record<string, string | null> = {}, method = 'POST') => {
  const h: Record<string, string> = {};
  for (const [k, v] of Object.entries({ ...GOOD, ...headers })) if (v !== null) h[k] = v;
  return api.request(path, { method, headers: h, body: JSON.stringify(body) });
};
const reply = (over: Record<string, unknown> = {}) => ({ itemId: ITEM, sourceKey: KEY, text: 'on it', ...over });

beforeEach(async () => {
  await reset();
  slackCalls = [];
  stubSlack();
  Object.assign(config, { slackUserToken: 'synthetic-user-token', gabbarOwnerId: OWNER, deskSlackSend: true });
  await InboxItems.insertMany([
    item(ITEM, [slackSrc(CH, `${CH}:${root}`, root, [ts(1), ts(2)]), { kind: 'github', id: 'g'.repeat(32), repo: 'a/b', prNumber: 1, permalink: 'x', label: 'a/b#1' },
      slackSrc(DM, `${DM}:dm`, null, [ts(5)])]),
    item(OTHER, [slackSrc('C0OTHER001', `C0OTHER001:${root}`, root, [ts(1)])]),
  ]);
  await SlackThreads.insertMany([cache(`${CH}:${root}`, CH, root, ['please look', 'and this']), cache(`${DM}:dm`, DM, null, ['x', 'y', 'z', 'w', 'dm hello'])]);
});
afterEach(() => { __slackSendTest.setSlack(null); Object.assign(config, saved); });
afterAll(teardown);

test('a reply posts into the stored thread as Raj, never where the body says, and lands in the item', async () => {
  const log = spyOn(console, 'log').mockImplementation(() => {});
  const res = await send('/desk/slack/reply', reply({ text: ' secret words ', channel: 'C0EVIL0001', thread_ts: '1.000000', threadTs: '2.000000' }));
  const lines = log.mock.calls.map(c => String(c[0])).filter(l => l.startsWith('audit desk-slack'));
  log.mockRestore();
  expect(res.status).toBe(200);
  expect(slackCalls).toEqual([{ method: 'chat.postMessage', body: { channel: CH, text: 'secret words', thread_ts: root } }]);
  const body = await res.json() as { message: { ts: string; text: string; via: string }; turn: string; needsYou: boolean };
  expect(body).toMatchObject({ message: { ts: ts(9), text: 'secret words', via: 'raj' }, turn: 'them', needsYou: false });
  expect((await SlackThreads.findOne({ _id: `${CH}:${root}` }))).toMatchObject({ lastTs: ts(9), lastOutboundTs: ts(9), messageCount: 3, itemTriage: { through: ts(9) } });
  expect((await InboxItems.findOne({ _id: ITEM }))).toMatchObject({ lastActivityTs: ts(9) });
  expect(lines).toHaveLength(1);
  expect(lines[0]).toContain(`"item":"${ITEM}"`);
  expect(lines[0]).toContain(`"channel":"${CH}"`);
  expect(lines[0]).toContain(`"ts":"${ts(9)}"`);
  expect(lines[0]).not.toContain('secret');
});

test('alsoToChannel broadcasts a thread reply; a DM posts unthreaded and refuses the broadcast', async () => {
  expect((await send('/desk/slack/reply', reply({ alsoToChannel: true }))).status).toBe(200);
  expect(slackCalls[0]!.body).toMatchObject({ thread_ts: root, reply_broadcast: true });
  slackCalls = [];
  expect((await send('/desk/slack/reply', reply({ sourceKey: `slack:${DM}:dm`, text: 'hi' }))).status).toBe(200);
  expect(slackCalls[0]!.body).toEqual({ channel: DM, text: 'hi' });
  expect((await send('/desk/slack/reply', reply({ sourceKey: `slack:${DM}:dm`, alsoToChannel: true }))).status).toBe(400);
  expect(slackCalls).toHaveLength(1);
});

test('CSRF guard: a custom header, JSON, our own origin and a same-origin fetch are all required', async () => {
  const bad: [string, Record<string, string | null>][] = [
    ['no intent header', { 'x-darbar-intent': null }],
    ['wrong intent value', { 'x-darbar-intent': 'yes' }],
    ['form content type (a plain cross-site form post)', { 'content-type': 'text/plain' }],
    ['no content type', { 'content-type': null }],
    ['no origin', { origin: null }],
    ['another site origin', { origin: 'https://evil.example' }],
    ['origin null (sandboxed frame)', { origin: 'null' }],
    ['another loopback port', { origin: 'http://localhost:5173' }],
    ['the public base url', { origin: 'https://darbar.example.com' }],
    ['no sec-fetch-site', { 'sec-fetch-site': null }],
    ['cross-site fetch', { 'sec-fetch-site': 'cross-site' }],
    ['same-site fetch', { 'sec-fetch-site': 'same-site' }],
  ];
  for (const [what, headers] of bad) {
    const r = await send('/desk/slack/reply', reply(), headers);
    expect([what, r.status]).toEqual([what, 403]);
    expect([what, (await send('/desk/slack/reaction', { itemId: ITEM, sourceKey: KEY, ts: ts(1), name: 'eyes' }, headers)).status]).toEqual([what, 403]);
    expect([what, (await send('/desk/slack/reaction', { itemId: ITEM, sourceKey: KEY, ts: ts(1), name: 'eyes' }, headers, 'DELETE')).status]).toEqual([what, 403]);
  }
  for (const origin of [`http://127.0.0.1:${config.port}`, `http://localhost:${config.port}`]) {
    expect((await send('/desk/slack/reply', reply(), { origin })).status).toBe(200);
  }
  expect(slackCalls).toHaveLength(2);
  expect((await api.request('/desk/slack/reply', { method: 'OPTIONS', headers: { origin: 'https://evil.example', 'access-control-request-method': 'POST' } })).headers.get('access-control-allow-origin')).toBeNull();
});

test('tunnel refusal: any x-forwarded-host, even empty, is refused on every send route', async () => {
  for (const value of ['darbar.example.com', '', 'localhost']) {
    const h = { 'x-forwarded-host': value };
    expect((await send('/desk/slack/reply', reply(), h)).status).toBe(403);
    expect((await send('/desk/slack/reaction', { itemId: ITEM, sourceKey: KEY, ts: ts(1), name: 'eyes' }, h)).status).toBe(403);
    expect((await send('/desk/slack/reaction', { itemId: ITEM, sourceKey: KEY, ts: ts(1), name: 'eyes' }, h, 'DELETE')).status).toBe(403);
  }
  expect(slackCalls).toEqual([]);
});

test('source ownership: the item must hold that Slack source, and a reaction ts must be a message of it', async () => {
  const other = `slack:C0OTHER001:${root}`;
  expect((await send('/desk/slack/reply', reply({ sourceKey: other }))).status).toBe(404);
  expect((await send('/desk/slack/reply', reply({ itemId: OTHER }))).status).toBe(404);
  expect((await send('/desk/slack/reply', reply({ sourceKey: 'github:a/b#1' }))).status).toBe(404);
  expect((await send('/desk/slack/reply', reply({ sourceKey: `slack:${CH}:9.000000` }))).status).toBe(404);
  expect((await send('/desk/slack/reply', reply({ itemId: 'c'.repeat(32) }))).status).toBe(404);
  const r = (over: Record<string, unknown>, method = 'POST') => send('/desk/slack/reaction', { itemId: ITEM, sourceKey: KEY, ts: ts(1), name: 'eyes', ...over }, {}, method);
  expect((await r({ sourceKey: other })).status).toBe(404);
  expect((await r({ ts: ts(77) })).status).toBe(404);
  expect((await r({ ts: ts(5) })).status).toBe(404);
  expect((await r({ itemId: OTHER })).status).toBe(404);
  expect((await r({ ts: ts(77) }, 'DELETE')).status).toBe(404);
  expect(slackCalls).toEqual([]);
});

test('bodies are string-typed and capped', async () => {
  for (const over of [{ text: 5 }, { text: '' }, { text: '   ' }, { text: 'x'.repeat(4001) }, { itemId: 7 }, { sourceKey: null }, { alsoToChannel: 'true' }, { text: 'a\u0000b' }]) {
    expect([JSON.stringify(over).slice(0, 40), (await send('/desk/slack/reply', reply(over))).status]).toEqual([JSON.stringify(over).slice(0, 40), 400]);
  }
  for (const over of [{ ts: 5 }, { ts: 'abc' }, { name: '' }, { name: 'Bad Name' }, { name: 'a'.repeat(200) }, { name: 7 }]) {
    expect((await send('/desk/slack/reaction', { itemId: ITEM, sourceKey: KEY, ts: ts(1), name: 'eyes', ...over })).status).toBe(400);
  }
  expect((await api.request('/desk/slack/reply', { method: 'POST', headers: GOOD, body: '[1]' })).status).toBe(400);
  expect(slackCalls).toEqual([]);
});

test('reactions add and remove as Raj, update the cache and stay idempotent', async () => {
  const body = { itemId: ITEM, sourceKey: KEY, ts: ts(1), name: ':eyes:' };
  const add = await send('/desk/slack/reaction', body);
  expect(add.status).toBe(200);
  expect(slackCalls[0]).toEqual({ method: 'reactions.add', body: { channel: CH, timestamp: ts(1), name: 'eyes' } });
  expect((await SlackThreads.findOne({ _id: `${CH}:${root}` }))!.messages[0]!.reactions).toEqual([{ name: 'eyes', users: [OWNER] }]);
  stubSlack(() => ({ ok: false, error: 'already_reacted' }));
  expect((await send('/desk/slack/reaction', body)).status).toBe(200);
  stubSlack();
  const del = await send('/desk/slack/reaction', body, {}, 'DELETE');
  expect(del.status).toBe(200);
  expect(slackCalls.at(-1)!.method).toBe('reactions.remove');
  expect((await SlackThreads.findOne({ _id: `${CH}:${root}` }))!.messages[0]!.reactions).toEqual([]);
  expect(toggleReaction([{ name: 'a', users: ['U1'] }], 'a', 'U2', true)).toEqual([{ name: 'a', users: ['U1', 'U2'] }]);
});

test('a Slack refusal changes nothing and leaks nothing; no token, and a runaway loop, stop before Slack', async () => {
  stubSlack(() => ({ ok: false, error: 'not_in_channel' }));
  const refused = await send('/desk/slack/reply', reply());
  expect(refused.status).toBe(502);
  expect(JSON.stringify(await refused.json())).not.toContain('synthetic-user-token');
  expect((await SlackThreads.findOne({ _id: `${CH}:${root}` }))!.messageCount).toBe(2);
  stubSlack(() => { throw new Error('boom synthetic-user-token'); });
  expect((await send('/desk/slack/reply', reply())).status).toBe(502);
  stubSlack();
  config.slackUserToken = '';
  expect((await send('/desk/slack/reply', reply())).status).toBe(503);
  config.slackUserToken = 'synthetic-user-token';
  slackCalls = [];
  stubSlack();
  let last = 200;
  for (let n = 0; n < 25 && last === 200; n++) last = (await send('/desk/slack/reply', reply({ text: 'n' + n }))).status;
  expect(last).toBe(429);
  expect(slackCalls.length).toBe(20);
});

test('only the Desk route sends: not on the inbox alias, and no MCP or Gabbar code names it', async () => {
  expect((await send('/inbox/slack/reply', reply())).status).toBe(404);
  const { readdirSync, readFileSync, statSync } = await import('node:fs');
  const files = (dir: string): string[] => readdirSync(dir).flatMap(f => statSync(dir + '/' + f).isDirectory() ? (f === 'node_modules' ? [] : files(dir + '/' + f)) : [dir + '/' + f]);
  const root = new URL('../../', import.meta.url).pathname;
  for (const app of ['mcp', 'gabbar']) {
    for (const f of files(root + app + '/src').filter(f => f.endsWith('.ts') && !f.endsWith('.test.ts'))) {
      expect([f, /desk\/slack|raj-send/.test(readFileSync(f, 'utf8'))]).toEqual([f, false]);
    }
  }
});

test('switched off by default: the routes answer 404 before any check and nothing is sent', async () => {
  // the default, read in a clean process (the live .env may turn the flag on)
  const probe = Bun.spawnSync(['bun', '-e', `import { config } from ${JSON.stringify(new URL('../../../packages/core/src/config.ts', import.meta.url).pathname)}; console.log(config.deskSlackSend)`],
    { cwd: (await import('node:os')).tmpdir(), env: { PATH: process.env.PATH ?? '' } });
  expect(probe.stdout.toString().trim()).toBe('false');
  config.deskSlackSend = false;
  expect((await send('/desk/slack/reply', reply())).status).toBe(404);
  expect((await send('/desk/slack/reaction', { itemId: ITEM, sourceKey: KEY, ts: ts(1), name: 'eyes' })).status).toBe(404);
  expect((await send('/desk/slack/reaction', { itemId: ITEM, sourceKey: KEY, ts: ts(1), name: 'eyes' }, {}, 'DELETE')).status).toBe(404);
  expect((await send('/desk/slack/reply', reply(), { 'x-darbar-intent': null })).status).toBe(404);
  expect(slackCalls).toEqual([]);
});

// DAR-513: an item an older writer left with two sources for one thread
const DUP = 'f'.repeat(32);
async function seedDuplicate() {
  await InboxItems.insertOne(item(DUP, [
    { ...slackSrc(CH, `${CH}:${root}`, root, [ts(1)]), id: 'first' },
    { ...slackSrc(CH, `${CH}:${root}`, root, [ts(3)]), id: 'second', sourceMessages: [{ ts: ts(3), user: 'U0OTHER', userName: 'Ada', text: 'only the second source holds this', via: null }] },
  ]));
}

test('Raj\'s reply joins the existing thread source: one source per thread afterwards, duplicates folded', async () => {
  await seedDuplicate();
  expect((await send('/desk/slack/reply', reply({ itemId: DUP }))).status).toBe(200);
  const sources = (await InboxItems.findOne({ _id: DUP }))!.sources as InboxSlackSource[];
  expect(sources).toHaveLength(1);
  expect(sources[0]).toMatchObject({ id: 'first', messageTs: [ts(1), ts(3), ts(9)], absorbedIds: expect.arrayContaining(['second']) });
  expect(slackCalls[0]!.body).toMatchObject({ channel: CH, thread_ts: root });
  // a plain item keeps its single source too
  expect((await send('/desk/slack/reply', reply())).status).toBe(200);
  expect((await InboxItems.findOne({ _id: ITEM }))!.sources.filter(s => s.kind === 'slack' && s.channel === CH)).toHaveLength(1);
});

test('a reaction finds any message of the thread: one only a later source holds, and Raj\'s own reply', async () => {
  await seedDuplicate();
  const react = (over: Record<string, unknown>) => send('/desk/slack/reaction', { itemId: DUP, sourceKey: KEY, ts: ts(3), name: 'eyes', ...over });
  expect((await react({})).status).toBe(200);
  expect(slackCalls.at(-1)).toMatchObject({ method: 'reactions.add', body: { timestamp: ts(3) } });
  expect((await send('/desk/slack/reply', reply({ itemId: DUP }))).status).toBe(200);
  expect((await react({ ts: ts(9), name: 'white_check_mark' })).status).toBe(200);
  expect((await react({ ts: ts(77) })).status).toBe(404);
});
