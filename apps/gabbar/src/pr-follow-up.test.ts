import { afterEach, beforeEach, expect, test } from 'bun:test';
import { config } from '@darbar/core';
import { forwardPRFollowUp } from './pr-follow-up';

const channel = 'C0SAMPLE006';
const self = 'UGABBAR';
const sender = 'ULEON';
const threadTs = '1795108764.810769';
const replyTs = '1795200000.000001';
const pr = 'https://github.com/Acme/web/pull/2107';
const threadURL = `https://acme.slack.com/archives/${channel}`;
const source = { channel, thread_ts: threadTs, ts: replyTs, user: sender, text: `fixed <@URAJ> <@${self}>` };
const review = { shortId: 'REV-33', origin: `${threadURL}/p1795108764810769`, description: `Review ${pr}`, status: 'in_review' };
const enabled = { t3: { enabled: true, dir: '/reviews' }, t3ThreadId: 'pr-reviews' };
const getPaths: string[] = [];
const posts: Record<string, unknown>[] = [];
const ids = new Set<unknown>();
let pages: Array<{ tasks: Array<typeof review>; truncated?: boolean; nextOffset?: number }>;
let context: object;
let failWrite: boolean;
let loseFirstResponse: boolean;
const savedFetch = globalThis.fetch;
const savedConfig = { apiUrl: config.apiUrl, gabbarPRReviewChannelId: config.gabbarPRReviewChannelId, t3Enabled: config.t3Enabled };

beforeEach(() => {
  pages = [{ tasks: [review] }];
  context = enabled;
  failWrite = false;
  loseFirstResponse = false;
  getPaths.length = posts.length = 0;
  ids.clear();
  Object.assign(config, { apiUrl: 'http://127.0.0.1:9/api', gabbarPRReviewChannelId: channel, t3Enabled: true });
  globalThis.fetch = (async (input, init) => {
    const url = new URL(String(input));
    if (url.host !== '127.0.0.1:9') throw new Error(`Unexpected host: ${url.host}`);
    if (url.pathname === '/api/feedback' && init?.method === 'POST') {
      const item = JSON.parse(String(init.body)) as Record<string, unknown>;
      posts.push(item);
      if (failWrite) return Response.json({}, { status: 503 });
      const idempotent = ids.has(item.idempotencyKey);
      ids.add(item.idempotencyKey);
      if (loseFirstResponse && !idempotent) return Response.json({}, { status: 503 });
      return Response.json({ shortId: 'REV-FB-46', idempotent });
    }
    getPaths.push(url.pathname + url.search);
    if (url.pathname === '/api/tasks') return Response.json(pages[Number(url.searchParams.get('offset'))]);
    if (url.pathname === '/api/projects/REV/context') return Response.json(context);
    return Response.json({}, { status: 404 });
  }) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = savedFetch;
  Object.assign(config, savedConfig);
});

const slack = (rootUser = sender, link = pr) => ({
  conversations: { replies: async () => ({ messages: [{ ts: threadTs, user: rootUser, text: link }] }) },
});

test('Leslie’s fixed mention queues the exact review with source provenance and one durable key', async () => {
  expect(await forwardPRFollowUp(slack(), source, self)).toEqual({ reply: 'Queued for PR Reviews (REV-FB-46).' });
  expect(await forwardPRFollowUp(slack(), source, self)).toEqual({ reply: null });
  expect(ids.size).toBe(1);
  const post = posts[0]!;
  expect(post).toMatchObject({
    taskRef: 'REV-33', author: 'Gabbar', authorType: 'agent',
    idempotencyKey: `gabbar:${channel}:${replyTs}:pr-follow-up`,
  });
  expect(post.body).toContain(`${threadURL}/p1795200000000001`);
  expect(post.body).toContain(sender);
  expect(post.body).toContain(pr);
  expect(post).not.toHaveProperty('slack');
});

test('wrong channel, another sender, no direct mention and non-ready text do not query REV', async () => {
  expect(await forwardPRFollowUp(slack(), { ...source, channel: 'COTHER' }, self)).toBeNull();
  expect(await forwardPRFollowUp(slack('UOTHER'), source, self)).toBeNull();
  for (const text of ['fixed', `not fixed <@${self}>`, `is it fixed? <@${self}>`, `thanks <@${self}>`]) {
    expect(await forwardPRFollowUp(slack(), { ...source, text }, self)).toBeNull();
  }
  expect(getPaths).toBeEmpty();
  expect(posts).toBeEmpty();
});

test('closed reviews, wrong Slack origins and mismatching PR links do not file', async () => {
  pages = [{ tasks: [{ ...review, status: 'done' }, { ...review, origin: `${threadURL}/p1795108764810770` }] }];
  expect(await forwardPRFollowUp(slack(), source, self)).toBeNull();
  pages = [{ tasks: [review] }];
  expect(await forwardPRFollowUp(slack(sender, `${pr}4`), source, self)).toBeNull();
  expect(posts).toBeEmpty();
});

test('an ambiguous match on a later page fails closed', async () => {
  pages = [{ tasks: [review], truncated: true, nextOffset: 1 }, { tasks: [{ ...review, shortId: 'REV-34' }] }];
  expect((await forwardPRFollowUp(slack(), source, self))?.reply).toContain('more than one');
  expect(posts).toBeEmpty();
});

test('disabled outbox and failed writes do not claim the reply was queued', async () => {
  context = { ...enabled, t3: null };
  expect((await forwardPRFollowUp(slack(), source, self))?.reply).toContain('no active destination');
  expect(posts).toBeEmpty();
  context = enabled;
  failWrite = true;
  expect((await forwardPRFollowUp(slack(), source, self))?.reply).toContain('write did not confirm');
  expect(ids.size).toBe(0);
});

test('a lost response after a successful write retries with the same key', async () => {
  loseFirstResponse = true;
  expect(await forwardPRFollowUp(slack(), source, self)).toEqual({ reply: 'Queued for PR Reviews (REV-FB-46).' });
  expect(posts).toHaveLength(2);
  expect(posts[1]).toEqual(posts[0]);
  expect(ids.size).toBe(1);
});
