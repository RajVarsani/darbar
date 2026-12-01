import { afterAll, afterEach, beforeEach, expect, test } from 'bun:test';
import { config, InboxItems, SlackInboxMeta, SlackThreads } from '@darbar/core';
import type { InboxItemDoc, SlackThreadDoc } from '@darbar/core';
import { api, req, reset, teardown } from './test-harness';
import { __slackListTest } from './slack-lists';
import { __slackSendTest } from './slack-send';

const saved = { slackUserToken: config.slackUserToken, gabbarOwnerId: config.gabbarOwnerId, deskSlackSend: config.deskSlackSend };
let calls: { method: string; params: Record<string, string> }[] = [];
const MEMBERS = [
  { id: 'U0ADA', name: 'ada', deleted: false, is_bot: false, profile: { display_name: 'Ada K', real_name: 'Ada King', image_48: 'https://avatars.slack-edge.com/a.png' } },
  { id: 'U0RAJ', name: 'raj', deleted: false, is_bot: false, profile: { display_name: '', real_name: 'Raj V', image_48: 'javascript:alert(1)' } },
  { id: 'U0GONE', name: 'gone', deleted: true, is_bot: false, profile: {} },
  { id: 'B0BOT', name: 'bot', deleted: false, is_bot: true, profile: {} },
  { id: 'USLACKBOT', name: 'slackbot', deleted: false, is_bot: false, profile: {} },
  { id: 'U0ZED', name: 'zed', deleted: false, is_bot: false, profile: { display_name: 'Zed' } },
];
const answers: Record<string, (p: Record<string, string>) => Record<string, unknown>> = {
  'users.list': p => p.cursor ? { ok: true, members: [MEMBERS[5]], response_metadata: { next_cursor: '' } } : { ok: true, members: MEMBERS.slice(0, 5), response_metadata: { next_cursor: 'page2' } },
  'usergroups.list': () => ({ ok: true, usergroups: [
    { id: 'S0ENG', handle: 'engineering', name: 'Engineering', user_count: 12, date_delete: 0 }, { id: 'S0OLD', handle: 'old', name: 'Old', user_count: 1, date_delete: 1700000000 }] }),
  'conversations.list': () => ({ ok: true, channels: [
    { id: 'C0DEV', name: 'dev', is_private: false, is_member: true }, { id: 'G0SEC', name: 'secret', is_private: true, is_member: true },
    { id: 'C0OLD', name: 'old', is_archived: true }, { id: 'C0PUB', name: 'announce', is_private: false, is_member: false }], response_metadata: { next_cursor: '' } }),
  'emoji.list': () => ({ ok: true, emoji: { party: 'https://emoji.slack-edge.com/p.png', 'party-alias': 'alias:party', thumb: 'alias:thumbsup', loop1: 'alias:loop2', loop2: 'alias:loop1', bad: 'javascript:1', 'bad name!': 'https://x/y.png' } }),
};
const stub = (over: Record<string, (p: Record<string, string>) => Record<string, unknown>> = {}, keepCache = false) => __slackListTest.setGet(async (method, params) => {
  calls.push({ method, params });
  const f = { ...answers, ...over }[method];
  const r = f ? f(params) : { ok: false, error: 'unknown_method' };
  if (!r.ok) throw new Error(String(r.error));
  return r;
}, keepCache);

beforeEach(async () => {
  await reset();
  await SlackInboxMeta.deleteMany({ _id: { $regex: '^dirlist:' } });
  calls = [];
  stub();
  Object.assign(config, { slackUserToken: 'synthetic-user-token', gabbarOwnerId: 'U0RAJ' });
});
afterEach(() => { __slackListTest.setGet(null); __slackSendTest.setSlack(null); Object.assign(config, saved); });
afterAll(teardown);

test('users: deleted, bots and Slackbot are dropped, names fall back, avatars are https only, paging is followed', async () => {
  const res = await req<any>('GET', '/desk/slack-directory/users');
  expect(res.status).toBe(200);
  expect(res.body).toMatchObject({ kind: 'users', stale: false });
  expect(res.body.items).toEqual([
    { id: 'U0ADA', name: 'ada', displayName: 'Ada K', realName: 'Ada King', avatarUrl: 'https://avatars.slack-edge.com/a.png', isMe: false },
    { id: 'U0RAJ', name: 'raj', displayName: 'Raj V', realName: 'Raj V', avatarUrl: null, isMe: true },
    { id: 'U0ZED', name: 'zed', displayName: 'Zed', realName: '', avatarUrl: null, isMe: false },
  ]);
  expect(calls.map(c => c.method)).toEqual(['users.list', 'users.list']);
  expect(calls[1]!.params.cursor).toBe('page2');
  expect(JSON.stringify(res.body)).not.toContain('synthetic-user-token');
});

test('user groups, channels Raj can see, and custom emoji with aliases resolved', async () => {
  expect((await req<any>('GET', '/desk/slack-directory/usergroups')).body.items).toEqual([{ id: 'S0ENG', handle: 'engineering', name: 'Engineering', memberCount: 12 }]);
  expect((await req<any>('GET', '/desk/slack-directory/channels')).body.items).toEqual([
    { id: 'C0PUB', name: 'announce', private: false, isMember: false }, { id: 'C0DEV', name: 'dev', private: false, isMember: true }, { id: 'G0SEC', name: 'secret', private: true, isMember: true }]);
  expect(calls.find(c => c.method === 'conversations.list')!.params).toMatchObject({ types: 'public_channel,private_channel', exclude_archived: 'true' });
  const emoji = (await req<any>('GET', '/desk/slack-directory/emoji')).body.items;
  expect(emoji).toEqual([
    { name: 'bad', url: null, aliasOf: null },
    { name: 'loop1', url: null, aliasOf: 'loop2' },
    { name: 'loop2', url: null, aliasOf: 'loop1' },
    { name: 'party', url: 'https://emoji.slack-edge.com/p.png', aliasOf: null },
    { name: 'party-alias', url: 'https://emoji.slack-edge.com/p.png', aliasOf: 'party' },
    { name: 'thumb', url: null, aliasOf: 'thumbsup' },
  ]);
});

test('cached 15 minutes; past that the old list is served at once and one background refresh runs; a failed refresh keeps the old list', async () => {
  await req('GET', '/desk/slack-directory/channels');
  expect((await req<any>('GET', '/desk/slack-directory/channels')).body.stale).toBe(false);
  expect(calls.filter(c => c.method === 'conversations.list')).toHaveLength(1);
  __slackListTest.age('channels', 16 * 60_000);
  stub({ 'conversations.list': () => ({ ok: true, channels: [{ id: 'C0NEW', name: 'fresh', is_private: false, is_member: true }], response_metadata: {} }) }, true);
  const stale = await req<any>('GET', '/desk/slack-directory/channels');
  expect(stale.status).toBe(200);
  await __slackListTest.settle();
  // a fresh process view: the refreshed list is now the cached one
  expect((await req<any>('GET', '/desk/slack-directory/channels')).body.items.map((c: any) => c.name)).toContain('fresh');
  __slackListTest.age('channels', 16 * 60_000);
  stub({ 'conversations.list': () => ({ ok: false, error: 'ratelimited' }) }, true);
  const failing = await req<any>('GET', '/desk/slack-directory/channels');
  await __slackListTest.settle();
  expect(failing.status).toBe(200);
  expect(failing.body.items.length).toBeGreaterThan(0);
});

test('the combined route reports a kind that Slack refuses without failing the rest; one kind alone answers 503 on a missing scope', async () => {
  stub({ 'usergroups.list': () => ({ ok: false, error: 'missing_scope' }) });
  const all = await req<any>('GET', '/desk/slack-directory');
  expect(all.status).toBe(200);
  expect(all.body.users.items).toHaveLength(3);
  expect(all.body.channels.items).toHaveLength(3);
  expect(all.body.usergroups).toMatchObject({ items: [], error: 'Slack refused the usergroups list: missing_scope' });
  const one = await req('GET', '/desk/slack-directory/usergroups');
  expect(one.status).toBe(503);
  expect(JSON.stringify(one.body)).not.toContain('synthetic');
  await SlackInboxMeta.deleteMany({ _id: { $regex: '^dirlist:' } }); // no stored copy to fall back on
  stub({ 'users.list': () => ({ ok: false, error: 'ratelimited' }) });
  expect((await req('GET', '/desk/slack-directory/users')).status).toBe(502);
  config.slackUserToken = '';
  expect((await req('GET', '/desk/slack-directory/users')).status).toBe(503);
  expect((await req('GET', '/desk/slack-directory/nope')).status).toBe(404);
});

test('local only: 403 with x-forwarded-host, even empty, on every directory route', async () => {
  for (const headers of [{ 'x-forwarded-host': 'darbar.example.com' }, { 'x-forwarded-host': '' }]) {
    for (const path of ['/desk/slack-directory', '/desk/slack-directory/users', '/desk/slack-directory/emoji', '/inbox/slack-directory/channels']) {
      expect([path, (await api.request(path, { headers })).status]).toEqual([path, 403]);
    }
  }
  expect(calls).toEqual([]);
});

test('the reply route posts Slack mrkdwn with user, group, channel and broadcast tokens exactly as typed', async () => {
  const CH = 'C0MRKDWN01', root = '1796040000.000000';
  const item: InboxItemDoc = { _id: 'a'.repeat(32), title: 't', summary: 's', state: 'needs_you', why: '', project: null, taskRef: null, lastActivityTs: '1796040001.000000', closedAt: null, closedBy: null,
    sources: [{ kind: 'slack', id: 's1', conversationId: `${CH}:${root}`, channel: CH, threadTs: root, fromTs: '1796040001.000000', toTs: '1796040001.000000', messageTs: ['1796040001.000000'], permalink: 'x', label: '#c', participantIds: [] }] };
  await InboxItems.insertOne(item);
  await SlackThreads.insertOne({ _id: `${CH}:${root}`, channel: CH, channelKind: 'channel', channelName: '#c', threadTs: root, title: 't', participants: [], messages: [{ ts: '1796040001.000000', user: 'U0ADA', userName: 'Ada', text: 'hi', via: null }],
    messageCount: 1, lastTs: '1796040001.000000', lastInboundTs: null, lastOutboundTs: null, reason: 'participant', closedAt: null, closedAtTs: null, project: null, projectSource: null, taskRef: null, feedbackRef: null,
    checkedAt: new Date(), createdAt: new Date(), updatedAt: new Date() } as SlackThreadDoc);
  const posted: Record<string, unknown>[] = [];
  __slackSendTest.setSlack(async (_m, body) => { posted.push(body); return { ok: true, ts: '1796040009.000000', message: { user: 'U0RAJ' } }; });
  config.deskSlackSend = true;
  const text = '*bold* _it_ `code`\n> quote\n<@U0ADA> <!subteam^S0ENG|@engineering> <#C0DEV|dev> <!here> <https://example.com|link> :party: &amp;';
  const r = await api.request('/desk/slack/reply', { method: 'POST', body: JSON.stringify({ itemId: item._id, sourceKey: `slack:${CH}:${root}`, text }),
    headers: { 'content-type': 'application/json', origin: `http://127.0.0.1:${config.port}`, 'sec-fetch-site': 'same-origin', 'x-darbar-intent': 'raj-send' } });
  expect(r.status).toBe(200);
  expect(posted[0]).toEqual({ channel: CH, text, thread_ts: root });
});
