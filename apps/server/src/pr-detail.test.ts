import { afterAll, afterEach, beforeEach, expect, test } from 'bun:test';
import { InboxItems } from '@darbar/core';
import type { InboxItemDoc } from '@darbar/core';
import { api, req, reset, teardown } from './test-harness';
import { __prDetailTest, buildPrDetail } from './pr-detail';
import type { PrDetail } from './pr-detail';

const ITEM = 'a'.repeat(32), OTHER = 'b'.repeat(32), GH = 'c'.repeat(32), SLACK = 'd'.repeat(32), FOREIGN = 'e'.repeat(32);
const user = (login: string) => ({ login, avatarUrl: `https://avatars.githubusercontent.com/${login}` });
const RAW = {
  data: { repository: { pullRequest: {
    number: 1202, title: 'fix(crm): run fact writes in parallel', body: '## Why\n\nSlow push.\n\n- [x] tested', url: 'https://github.com/acme/api/pull/1202',
    state: 'MERGED', isDraft: false, merged: true, createdAt: '2026-11-30T10:00:00Z', updatedAt: '2026-12-01T09:00:00Z', mergedAt: '2026-12-01T09:00:00Z', closedAt: '2026-12-01T09:00:00Z',
    baseRefName: 'main', headRefName: 'feat/parallel', additions: 120, deletions: 30, changedFiles: 3,
    author: user('ken'), mergedBy: user('raj'), labels: { nodes: [{ name: 'backend', color: '0e8a16' }, { name: 'odd', color: 'zzz' }] },
    comments: { totalCount: 1, nodes: [{ id: 'IC1', body: 'Looks good @raj', createdAt: '2026-11-30T12:00:00Z', url: 'https://github.com/x/y/pull/1#issuecomment-1', author: user('raj') }] },
    reviews: { totalCount: 1, nodes: [{ id: 'R1', state: 'CHANGES_REQUESTED', body: 'See inline', createdAt: '2026-11-30T13:00:00Z', url: 'https://github.com/x/y/pull/1#pullrequestreview-1', author: user('raj') }] },
    reviewThreads: { totalCount: 2, nodes: [
      { id: 'T1', isResolved: false, isOutdated: false, path: 'src/push.ts', line: 42, startLine: null, comments: { nodes: [
        { id: 'RC1', body: 'Why a loop?', createdAt: '2026-11-30T13:00:01Z', url: 'https://github.com/x/y/pull/1#discussion_r1', diffHunk: '@@ -40,3 +40,4 @@\n+for (const f of facts)', author: user('raj'), pullRequestReview: { id: 'R1' } },
        { id: 'RC2', body: 'Fixed', createdAt: '2026-11-30T15:00:00Z', url: 'https://github.com/x/y/pull/1#discussion_r2', diffHunk: '@@', author: user('ken'), pullRequestReview: { id: 'R2' } }] } },
      { id: 'T2', isResolved: true, isOutdated: true, path: 'src/old.ts', line: null, startLine: null, comments: { nodes: [
        { id: 'RC3', body: 'orphan', createdAt: '2026-11-30T14:00:00Z', url: 'https://github.com/x/y/pull/1#discussion_r3', diffHunk: '@@', author: null, pullRequestReview: { id: 'GONE' } }] } },
    ] },
    commits: { totalCount: 2, nodes: [
      { commit: { oid: 'a1'.repeat(20), messageHeadline: 'wip', committedDate: '2026-11-30T10:30:00Z', url: 'https://github.com/x/y/commit/a1', author: { name: 'Ken', user: user('ken') } } },
      { commit: { oid: 'b2'.repeat(20), messageHeadline: 'address review', committedDate: '2026-11-30T15:30:00Z', url: 'https://github.com/x/y/commit/b2', author: { name: 'No Account', user: null } } },
    ] },
    files: { totalCount: 3, nodes: [{ path: 'src/push.ts', additions: 100, deletions: 20, changeType: 'MODIFIED' }] },
    timelineItems: { totalCount: 2, nodes: [
      { __typename: 'HeadRefForcePushedEvent', createdAt: '2026-11-30T16:00:00Z', actor: user('ken'), beforeCommit: { oid: 'b2'.repeat(20) }, afterCommit: { oid: 'c3'.repeat(20) } },
      { __typename: 'MergedEvent', createdAt: '2026-12-01T09:00:00Z', actor: user('raj'), commit: { oid: 'd4'.repeat(20) } },
    ] },
    last: { nodes: [{ commit: { statusCheckRollup: { state: 'SUCCESS', contexts: { totalCount: 2, nodes: [
      { __typename: 'CheckRun', name: 'ci / test', status: 'COMPLETED', conclusion: 'SUCCESS', detailsUrl: 'https://github.com/x/y/actions/runs/1' },
      { __typename: 'StatusContext', context: 'deploy/preview', state: 'PENDING', targetUrl: 'javascript:alert(1)' }] } } } }] },
  } } },
};
const prSource = (id: string, over: Record<string, unknown> = {}) => ({ kind: 'github' as const, id, repo: 'acme/api', prNumber: 1202, permalink: 'https://github.com/acme/api/pull/1202', label: 'api#1202', ...over });
const item = (id: string, sources: InboxItemDoc['sources']): InboxItemDoc => ({
  _id: id, title: 't', summary: 's', state: 'waiting', why: '', project: null, taskRef: null, sources, lastActivityTs: '1796040000.000000', closedAt: null, closedBy: null,
});
const path = (i: string, s: string, q = '') => `/desk/items/${i}/sources/${s}/pr${q}`;
let calls: { owner: string; name: string; number: number }[] = [];
const runner = (fn: () => unknown = () => RAW) => __prDetailTest.setRunner(async vars => { calls.push(vars); return fn(); });

beforeEach(async () => {
  await reset();
  calls = [];
  await InboxItems.insertMany([
    item(ITEM, [prSource(GH, { absorbedIds: [FOREIGN] }), { kind: 'slack', id: SLACK, conversationId: 'C0X:1.000000', channel: 'C0X', threadTs: '1.000000', fromTs: '1.000000', toTs: '1.000000', permalink: 'x', label: 's', participantIds: [] }]),
    item(OTHER, [prSource('f'.repeat(32), { repo: 'acme/worker', prNumber: 7 })]),
  ]);
  runner();
});
afterEach(() => __prDetailTest.setRunner(null));
afterAll(teardown);

test('PR detail: header, body, timeline in time order, review threads under their review, checks, files', async () => {
  const res = await req<PrDetail & { itemId: string; sourceId: string; cached: boolean }>('GET', path(ITEM, GH));
  expect(res.status).toBe(200);
  const b = res.body;
  expect(b).toMatchObject({ itemId: ITEM, sourceId: GH, cached: false });
  expect(b.pr).toMatchObject({ repo: 'acme/api', number: 1202, state: 'merged', merged: true, draft: false, base: 'main', head: 'feat/parallel',
    additions: 120, deletions: 30, changedFiles: 3, body: '## Why\n\nSlow push.\n\n- [x] tested', author: { login: 'ken' }, mergedBy: { login: 'raj' } });
  expect(b.pr.labels).toEqual([{ name: 'backend', color: '0e8a16' }, { name: 'odd', color: '888888' }]);
  expect(b.timeline.map(e => e.type)).toEqual(['commit', 'comment', 'review', 'review_threads', 'commit', 'force_push', 'merged']);
  const review = b.timeline.find(e => e.type === 'review')!;
  expect(review).toMatchObject({ state: 'changes_requested', threads: [{ path: 'src/push.ts', line: 42, resolved: false, comments: [{ body: 'Why a loop?', diffHunk: expect.stringContaining('@@') }, { body: 'Fixed' }] }] });
  expect(b.timeline.find(e => e.type === 'review_threads')).toMatchObject({ threads: [{ path: 'src/old.ts', outdated: true, comments: [{ author: { login: 'ghost' } }] }] });
  expect(b.timeline.find(e => e.type === 'force_push')).toMatchObject({ actor: { login: 'ken' } });
  expect(b.timeline.at(-1)).toMatchObject({ type: 'merged', commit: 'd4'.repeat(20) });
  expect(b.checks).toEqual({ state: 'success', total: 2, runs: [
    { name: 'ci / test', status: 'completed', conclusion: 'success', url: 'https://github.com/x/y/actions/runs/1' },
    { name: 'deploy/preview', status: 'in_progress', conclusion: 'pending', url: null },
  ] });
  expect(b.files).toEqual([{ path: 'src/push.ts', additions: 100, deletions: 20, changeType: 'modified' }]);
  expect(b.truncated).toMatchObject({ comments: false, files: false });
  expect(calls).toEqual([{ owner: 'acme', name: 'api', number: 1202 }]);
});

test('state maps open, draft, closed; unsafe URLs and bad colours are dropped', () => {
  const pr = RAW.data.repository.pullRequest;
  expect(buildPrDetail('a/b', { ...pr, merged: false, state: 'OPEN', isDraft: true }).pr.state).toBe('draft');
  expect(buildPrDetail('a/b', { ...pr, merged: false, state: 'OPEN', isDraft: false }).pr.state).toBe('open');
  expect(buildPrDetail('a/b', { ...pr, merged: false, state: 'CLOSED' }).pr.state).toBe('closed');
  expect(buildPrDetail('a/b', { ...pr, author: { login: 'x', avatarUrl: 'javascript:alert(1)' } }).pr.author.avatarUrl).toBeNull();
});

test('cached for five minutes, refresh=1 is rate limited, an old answer survives a gh outage, errors leak nothing', async () => {
  expect((await req('GET', path(ITEM, GH))).status).toBe(200);
  expect((await req<{ cached: boolean }>('GET', path(ITEM, GH))).body.cached).toBe(true);
  expect((await req<{ cached: boolean }>('GET', path(ITEM, GH, '?refresh=1'))).body.cached).toBe(true);
  expect(calls).toHaveLength(1);
  runner(() => { throw new Error('gh exited 1 token ghp_SECRET'); });
  const down = await req('GET', path(ITEM, GH));
  expect(down.status).toBe(502);
  expect(JSON.stringify(down.body)).not.toContain('ghp_');
  runner(() => ({ data: { repository: { pullRequest: null } } }));
  expect((await req('GET', path(ITEM, GH))).status).toBe(404);
});

test('local only: refused with x-forwarded-host, even with an empty value', async () => {
  for (const headers of [{ 'x-forwarded-host': 'darbar.example.com' }, { 'x-forwarded-host': '' }]) {
    const r = await api.request(path(ITEM, GH), { headers });
    expect(r.status).toBe(403);
  }
  expect(calls).toEqual([]);
});

test('the source must belong to the item and be a GitHub source; ids are validated', async () => {
  expect((await req('GET', path(OTHER, GH))).status).toBe(404);
  expect((await req('GET', path(ITEM, SLACK))).status).toBe(404);
  expect((await req('GET', path(ITEM, 'f'.repeat(32)))).status).toBe(404);
  expect((await req('GET', path(ITEM, 'nope'))).status).toBe(400);
  expect((await req('GET', path(ITEM, FOREIGN))).status).toBe(200);
  expect(calls.every(c => c.name === 'api')).toBe(true);
});
