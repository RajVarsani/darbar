import { beforeEach, afterAll, test, expect } from 'bun:test';
import { reset, teardown } from './test-harness';
import { InboxItems } from '@darbar/core';
import { githubReviewSource, linearUpdateSource } from './item-source-events';
import { triageItemSource } from './inbox-item-triage';

beforeEach(reset);
afterAll(teardown);
const route = { project: 'DAR', taskRef: 'DAR-42' };
const now = new Date().toISOString();
const review = githubReviewSource({
  provider: 'github', providerEventId: 'review:5', sourceKey: 'pr', sourceUrl: 'https://github.com/r/p/pull/12#pullrequestreview-5',
  actor: { id: '1', login: 'a' }, occurredAt: now, kind: 'review_submitted', verdict: 'changes_requested',
});
test('a review creates one orchestrator item and later reviews join by PR across tasks', async () => {
  await triageItemSource(review, now, route);
  await triageItemSource(review, now, route);
  await triageItemSource({ ...review, id: 'second', reviewId: '6' }, now, { ...route, taskRef: 'DAR-9' });
  const items = await InboxItems.find().toArray();
  expect(items).toHaveLength(1);
  expect(items[0]).toMatchObject({ ...route, state: 'with_orchestrator' });
  expect(items[0]!.sources).toHaveLength(1);
  expect(items[0]!.sources[0]).toMatchObject({ kind: 'github', reviewId: '6', reviews: [{ reviewId: '5' }, { reviewId: '6' }] });
});
test('a changes request on a Slack-linked PR stays with its current orchestrator', async () => {
  await InboxItems.insertOne({ _id: 'existing', title: 'Review', summary: '', state: 'with_orchestrator',
    project: 'OPS', taskRef: 'OPS-3', why: '', closedAt: null, closedBy: null, lastActivityTs: '0',
    sources: [{ kind: 'slack', id: 'message', channel: 'D1', conversationId: 'D1:dm', threadTs: null,
      fromTs: '1', toTs: '1', participantIds: [], permalink: 'https://app.slack.com', label: 'Review', reviewPrs: ['r/p#12'] }] });
  await triageItemSource(review, now, route);
  expect(await InboxItems.countDocuments()).toBe(1);
  expect(await InboxItems.findOne()).toMatchObject({ taskRef: 'OPS-3', project: 'OPS', state: 'with_orchestrator',
    sources: [{ kind: 'slack' }, { kind: 'github', reviewId: '5', state: 'changes_requested' }] });
});
test('Linear status joins the issue item', async () => {
  const issue = { id: 'issue', identifier: 'PLAT-1', url: 'https://linear.app/work/issue/PLAT-1' };
  await triageItemSource(review, now, route);
  const status = linearUpdateSource(issue, 'status', 'started', now, issue.url);
  await triageItemSource(status, now, route);
  await triageItemSource({ ...status, id: 'closed' }, now, { ...route, taskRef: null });
  expect(await InboxItems.countDocuments()).toBe(1);
  expect((await InboxItems.findOne())!.sources.map(s => s.kind)).toEqual(['github', 'linear']);
});

test('routing a review preserves T3 delivery arguments and does not call GitHub', async () => {
  const { routeGithubReview } = await import('./github-review-runtime');
  const deliveries: unknown[] = [];
  const send = routeGithubReview(async (...args) => { deliveries.push(args); });
  const event = { provider: 'github', providerEventId: 'review:5', sourceKey: 'pr', sourceUrl: review.permalink,
    actor: { id: '1', login: 'a' }, occurredAt: now, kind: 'review_submitted', verdict: 'changes_requested' } as const;
  const key = JSON.stringify(['owner', 'projectId', route.taskRef, 'github', event.providerEventId]);
  await send('thread', event, key);
  expect(deliveries).toEqual([['thread', event, key]]);
  expect(await InboxItems.findOne()).toMatchObject(route);
});

test('Linear comment intake uses only queries and follows mention pages', async () => {
  const { graphqlLinearClient } = await import('./linear');
  const pages: unknown[] = [];
  const url = 'https://linear.app/work/profiles/raj';
  const client = graphqlLinearClient('fixture', { fetch: (async (_url, init) => {
    const { query, variables } = JSON.parse(String(init?.body));
    expect(query.trimStart().startsWith('query(')).toBe(true);
    pages.push(variables.after);
    const body = variables.after ? '[Raj](' + url + ')' : 'plain comment';
    return Response.json({ data: { viewer: { url }, comments: { nodes: [{ id: 'one', body, url, createdAt: now, issue: { labelIds: ['label'] } }],
      pageInfo: { hasNextPage: !variables.after, endCursor: 'page2' } } } });
  }) as typeof fetch });
  expect(await client.mentionsSince!('label', now, now)).toHaveLength(1);
  expect(pages).toEqual([null, 'page2']);
});
