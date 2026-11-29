import { expect, test } from 'bun:test';
import { pollGithubReviews } from './github-review-events.ts';
import type { GithubReviewCursor, GithubReviewReader, GithubReviewSubscription } from './github-review-events.ts';
import { subscriptionDeliveryKey } from './subscription-events.ts';

const accountId = '9001';
const destination = { ownerId: 'private-owner', workItemId: 'private-oncall-266', projectId: 'ONCALL' };
const baselineAt = Date.parse('2026-11-27T19:30:00Z');
const before = '2026-11-27T19:29:59Z';
const after = '2026-11-27T19:30:01Z';
const now = () => baselineAt + 250;

// ONCALL-266 PR paths. Repository, review and user data are synthetic.
function fixture(name: string, number: number, repoId: number) {
  const slug = `Acme/${name}`;
  const webUrl = `https://github.com/${slug}/pull/${number}`;
  const path = `/repos/${slug.toLowerCase()}/pulls/${number}`;
  const key = `github:github.com:repo:${repoId}:pull_request:${number}`;
  const subscription: GithubReviewSubscription = {
    id: `subscription-${name}`, destination, accountId, source: { url: webUrl, key },
  };
  return { subscription, path, webUrl, key, number, repoId };
}

const api = fixture('api', 1202, 201);
const worker = fixture('worker', 426, 202);
const unrelated = fixture('api', 1203, 201);

function review(pr: typeof api, id: number, extra: Record<string, unknown> = {}) {
  return {
    id, state: 'APPROVED', submitted_at: after,
    user: { id: 8001, login: 'fixture-reviewer', type: 'User' },
    pull_request_url: `https://api.github.com${pr.path}`,
    html_url: `${pr.webUrl}#pullrequestreview-${id}`,
    ...extra,
  };
}

type Page = { rows: unknown[]; link?: string } | { status: number };

function reader(pr: typeof api, pages: Record<number, Page>, repoId = pr.repoId) {
  const calls: string[] = [];
  const session: GithubReviewReader = {
    accountId,
    get: async (path) => {
      calls.push(path);
      if (path === pr.path) return Response.json({ base: { repo: { id: repoId } }, number: pr.number, html_url: pr.webUrl });
      const page = /^\?per_page=100&page=([1-9]\d*)$/.exec(path.slice(`${pr.path}/reviews`.length));
      if (!path.startsWith(`${pr.path}/reviews?`) || !page) return new Response(null, { status: 404 });
      const result = pages[Number(page[1])];
      if (!result || 'status' in result) return new Response(null, { status: result?.status ?? 404 });
      return Response.json(result.rows, { headers: result.link ? { link: result.link } : {} });
    },
  };
  return { session, calls };
}

function link(pr: typeof api, page: number, rel: 'next' | 'last', byRepoId = false) {
  const path = byRepoId ? `/repositories/${pr.repoId}/pulls/${pr.number}` : pr.path;
  return `<https://api.github.com${path}/reviews?per_page=100&page=${page}>; rel="${rel}"`;
}

async function baseline(pr = api, rows: unknown[] = []): Promise<GithubReviewCursor> {
  const result = await pollGithubReviews(reader(pr, { 1: { rows } }).session, pr.subscription, null, { now });
  if (result.kind !== 'baseline') throw new Error(JSON.stringify(result));
  expect(result.events).toEqual([]);
  return result.cursor;
}

test('baselines both linked PRs silently and suppresses history first seen on a later poll', async () => {
  const apiCursor = await baseline(api, [review(api, 1, { submitted_at: before }), review(api, 2)]);
  const workerCursor = await baseline(worker, [review(worker, 3, { submitted_at: before })]);
  const apiPoll = await pollGithubReviews(reader(api, {
    1: { rows: [review(api, 1, { submitted_at: before }), review(api, 2), review(api, 4, { submitted_at: before })] },
  }).session, api.subscription, apiCursor);
  expect(apiPoll).toEqual({ kind: 'unchanged', cursor: apiCursor, destination, events: [] });
  const workerPoll = await pollGithubReviews(reader(worker, {
    1: { rows: [review(worker, 5, { state: 'CHANGES_REQUESTED' })] },
  }).session, worker.subscription, workerCursor);
  expect(workerPoll.kind).toBe('events');
  expect(workerPoll.kind === 'events' && workerPoll.events[0]?.verdict).toBe('changes_requested');
});

test('normalizes both pages and deduplicates repeated rows without relying on review ID order', async () => {
  const cursor = await baseline();
  const first = review(api, 500);
  const second = review(api, 20, { state: 'COMMENTED', submitted_at: '2026-11-27T19:30:02Z' });
  const { session, calls } = reader(api, {
    1: { rows: [first], link: [link(api, 2, 'next', true), link(api, 2, 'last', true)].join(', ') },
    2: { rows: [first, second] },
  });
  const result = await pollGithubReviews(session, api.subscription, cursor);
  expect(calls).toEqual([api.path, `${api.path}/reviews?per_page=100&page=1`, `${api.path}/reviews?per_page=100&page=2`]);
  expect(result.kind).toBe('events');
  if (result.kind !== 'events') throw new Error(JSON.stringify(result));
  expect(result.destination).toEqual(destination);
  expect(result.events).toEqual([
    {
      provider: 'github', providerEventId: `${api.key}:review:500`, sourceKey: api.key,
      sourceUrl: `${api.webUrl}#pullrequestreview-500`, occurredAt: '2026-11-27T19:30:01.000Z',
      actor: { id: '8001', login: 'fixture-reviewer' }, kind: 'review_submitted', verdict: 'approved',
    },
    {
      provider: 'github', providerEventId: `${api.key}:review:20`, sourceKey: api.key,
      sourceUrl: `${api.webUrl}#pullrequestreview-20`, occurredAt: '2026-11-27T19:30:02.000Z',
      actor: { id: '8001', login: 'fixture-reviewer' }, kind: 'review_submitted', verdict: 'commented',
    },
  ]);
});

test('a missing promised page leaves no partial batch and retry reads from page one', async () => {
  const cursor = await baseline();
  const first = { rows: [review(api, 10)], link: link(api, 2, 'next') };
  const second = { rows: [review(api, 11)] };
  const pages = { 1: first, 2: second };
  expect(await pollGithubReviews(reader(api, { 1: first }).session, api.subscription, cursor))
    .toEqual({ kind: 'error', code: 'http', status: 404 });
  expect(await pollGithubReviews(reader(api, { 1: first, 2: { rows: [] } }).session, api.subscription, null, { now }))
    .toEqual({ kind: 'error', code: 'invalid_response' });
  expect(cursor.seenEventIds).toEqual([]);
  const { session, calls } = reader(api, pages);
  const retry = await pollGithubReviews(session, api.subscription, cursor);
  expect(calls[1]).toBe(`${api.path}/reviews?per_page=100&page=1`);
  expect(retry.kind !== 'error' && retry.events.map(event => event.providerEventId))
    .toEqual([`${api.key}:review:10`, `${api.key}:review:11`]);
});

test('rejects skipped pages and links to another PR without following them', async () => {
  const cursor = await baseline();
  for (const invalidLink of [link(api, 3, 'next'), link(api, 2, 'last'), link(unrelated, 2, 'next')]) {
    const { session, calls } = reader(api, { 1: { rows: [review(api, 10)], link: invalidLink } });
    expect(await pollGithubReviews(session, api.subscription, cursor)).toEqual({ kind: 'error', code: 'invalid_response' });
    expect(calls).toHaveLength(2);
  }
});

test('replay preserves delivery identity and a persisted cursor suppresses edits and reappearing rows', async () => {
  const cursor = await baseline();
  const { session } = reader(api, { 1: { rows: [review(api, 10)] } });
  const batch = await pollGithubReviews(session, api.subscription, cursor);
  if (batch.kind !== 'events') throw new Error(JSON.stringify(batch));
  const replay = await pollGithubReviews(session, api.subscription, JSON.parse(JSON.stringify(cursor)));
  expect(replay).toEqual(batch);
  const key = subscriptionDeliveryKey(destination, batch.events[0]!);
  expect(replay.kind === 'events' && subscriptionDeliveryKey(replay.destination, replay.events[0]!)).toBe(key);
  expect(subscriptionDeliveryKey({ ...destination, ownerId: 'other-owner' }, batch.events[0]!)).not.toBe(key);
  const saved = JSON.parse(JSON.stringify(batch.cursor));
  const empty = await pollGithubReviews(reader(api, { 1: { rows: [] } }).session, api.subscription, saved);
  expect(empty).toEqual({ kind: 'unchanged', cursor: saved, destination, events: [] });
  const edited = reader(api, { 1: { rows: [review(api, 10, { state: 'DISMISSED', body: 'changed' })] } });
  expect(await pollGithubReviews(edited.session, api.subscription, saved))
    .toEqual({ kind: 'unchanged', cursor: saved, destination, events: [] });
});

test('ignores review drafts, bots and deleted reviewers, and detects a draft when it is submitted', async () => {
  const draft = review(api, 9, { state: 'PENDING', submitted_at: null });
  const bot = review(api, 10, { user: { id: 66, login: 'fixture-bot[bot]', type: 'Bot' } });
  const deleted = review(api, 11, { user: null });
  const cursor = await baseline();
  const pending = reader(api, { 1: { rows: [draft, bot, deleted] } });
  expect(await pollGithubReviews(pending.session, api.subscription, cursor))
    .toEqual({ kind: 'unchanged', cursor, destination, events: [] });
  const submitted = reader(api, { 1: { rows: [review(api, 9, { submitted_at: new Date(baselineAt).toISOString() }), bot, deleted] } });
  const result = await pollGithubReviews(submitted.session, api.subscription, cursor);
  expect(result.kind !== 'error' && result.events.map(event => event.providerEventId)).toEqual([`${api.key}:review:9`]);
});

test('rejects unrelated PR rows and verifies repository identity before listing any reviews', async () => {
  const cursor = await baseline();
  const mixed = reader(api, { 1: { rows: [review(api, 10), review(unrelated, 11)] } });
  expect(await pollGithubReviews(mixed.session, api.subscription, cursor))
    .toEqual({ kind: 'error', code: 'invalid_response' });
  const rebound = reader(api, {}, 303);
  expect(await pollGithubReviews(rebound.session, api.subscription, cursor)).toEqual({ kind: 'error', code: 'scope' });
  expect(rebound.calls).toEqual([api.path]);
});

test('rejects a cursor from a different activation, owner or PR and an unbound account before reading', async () => {
  const cursor = await baseline();
  const { session, calls } = reader(api, {});
  const otherOwner = { ...api.subscription, destination: { ...destination, ownerId: 'other-owner' } };
  const reactivated = { ...api.subscription, id: 'new-activation' };
  for (const subscription of [otherOwner, reactivated, worker.subscription]) {
    expect(await pollGithubReviews(session, subscription, cursor)).toEqual({ kind: 'error', code: 'scope' });
  }
  expect(await pollGithubReviews({ ...session, accountId: '9002' }, api.subscription, null))
    .toEqual({ kind: 'error', code: 'scope' });
  expect(calls).toEqual([]);
});
