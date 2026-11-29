import { test, expect } from 'bun:test';
import { Database } from 'bun:sqlite';
import { rateLimitedReader, projectRoute, sweepLinkedReviews } from './github-review-runtime';
import { writeReviewLink } from './github-subscriptions';
import type { SubscriptionEvent } from './subscription-events';

test('only the explicitly linked ONCALL-266 review reaches its project thread', async () => {
  using db = new Database(':memory:');
  const accountId = '9001';
  const ownerId = 'fixture';
  const url = 'https://github.com/example/api/pull/7';
  const link = (on:boolean) => writeReviewLink(db,ownerId,accountId,'ONCALL-266',url,on);
  link(true);
  let threadId = 'owner-thread';
  let failed = true;
  const reviews: unknown[] = [];
  const sends: { thread: string; event: SubscriptionEvent }[] = [];
  const paths: string[] = [];
  const options = { enabled: false, ownerId, reader: { accountId, async get(path: string) {
    paths.push(path);
    if (failed) return new Response(null,{status:500});
    return Response.json(path.includes('/reviews?') ? reviews : { base: { repo: { id: 201 } }, number: 7, html_url: url });
  } }, async send(thread: string, event: SubscriptionEvent) { sends.push({thread, event}); } };
  const sweep = () => sweepLinkedReviews(db, options, async item => item === 'ONCALL-266'
    ? { projectId: 'ONCALL', threadId } : null);
  await sweep();
  expect([paths.length, sends.length]).toEqual([0,0]);
  options.enabled = true;
  await sweep();
  failed = false;
  reviews.push({ id: 11, state: 'APPROVED', submitted_at: new Date().toISOString(),
    user: { id: 22, login: 'reviewer', type: 'User' }, pull_request_url: 'https://api.github.com/repos/example/api/pulls/7',
    html_url: url + '#pullrequestreview-11' });
  options.send = async () => { throw new Error('temporary failure'); };
  await sweep();
  threadId = 'replacement';
  db.run('UPDATE github_review_outbox SET retryAt=0');
  options.send = async (thread,event) => { sends.push({thread,event}); };
  await sweep();
  await sweep();
  expect(sends).toHaveLength(1);
  expect(sends[0]).toMatchObject({ thread: 'replacement', event: { actor: { login: 'reviewer' },
    verdict: 'approved', sourceUrl: url + '#pullrequestreview-11' } });
  link(false);
  expect(db.query('SELECT * FROM github_subscriptions').all()).toHaveLength(0);
  expect(db.query('SELECT * FROM github_review_outbox').all()).toHaveLength(0);
  reviews.push({ id: 12, state: 'APPROVED', submitted_at: new Date().toISOString(),
    user: { id: 22, login: 'reviewer', type: 'User' }, pull_request_url: 'https://api.github.com/repos/example/api/pulls/7',
    html_url: url + '#pullrequestreview-12' });
  await Bun.sleep(1000);
  link(true);
  await sweep();
  expect(sends).toHaveLength(1);
  expect(paths.every(path => /^\/repos\/example\/api\/pulls\/7(?:\/|$)/.test(path))).toBe(true);
});

test('project prefixes and tasks belonging to archived projects have no destination',async () => {
  let projectReads = 0;
  const projects = {findOne: async (query:{archivedAt?:null}) => {
    projectReads++;
    return query.archivedAt === null ? null : {_id:'old',t3ThreadId:'archived'};
  }};
  expect(await projectRoute('DAR',{findOne:async()=>null} as never,projects as never)).toBeNull();
  expect(projectReads).toBe(0);
  expect(await projectRoute('DAR-464',{findOne:async()=>({projectId:'old'})} as never,projects as never)).toBeNull();
});

for (const status of [403,429]) test('account-wide backoff after '+status,async () => {
  let calls = 0;
  const headers = status === 429 ? new Headers({'Retry-After':'90'}) :
    new Headers({'x-ratelimit-remaining':'0','x-ratelimit-reset':String(Math.ceil(Date.now()/1000)+90)});
  const reader = rateLimitedReader(async () => { calls++; return new Response(null,{status,headers}); },1000);
  await reader.get('/first');
  await expect(reader.get('/second')).rejects.toThrow();
  expect(reader.nextDelay()).toBeGreaterThan(89000);
  expect(calls).toBe(1);
});

test('a permission 403 with quota left does not pause the account',async () => {
  let calls = 0;
  const reader = rateLimitedReader(async () => { calls++; return new Response(null,{status:403,headers:{'x-ratelimit-remaining':'4999'}}); },1000);
  await reader.get('/private-pr');
  await reader.get('/other-pr');
  expect(calls).toBe(2);
  expect(reader.nextDelay()).toBe(1000);
});
