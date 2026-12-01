import { afterAll, afterEach, beforeEach, expect, test } from 'bun:test';
import { config, InboxItems } from '@darbar/core';
import type { InboxGithubSource, InboxItemDoc, InboxLinearSource, InboxSlackSource } from '@darbar/core';
import { reset, teardown } from './test-harness';
import { __prPollTest, batchQuery, factsOf, pollPrStates, startPrPoll } from './pr-poll';
import type { PollPr } from './pr-poll';

const REVIEW_CH = 'C0PRREVIEW1', OTHER_CH = 'C0GENERAL01';
const saved = { review: config.gabbarPRReviewChannelId, poll: config.prPollMs };
const id = (c: string) => c.repeat(32);
const ts = (n: number) => `${1796040000 + n}.000000`;
const slack = (channel: string, reviewPrs?: string[]): InboxSlackSource => ({ kind: 'slack', id: 's' + channel, conversationId: `${channel}:${ts(1)}`, channel, threadTs: ts(1),
  fromTs: ts(1), toTs: ts(1), messageTs: [ts(1)], permalink: 'x', label: '#c', participantIds: [], ...(reviewPrs ? { reviewPrs } : {}) });
const pr = (n: number, over: Partial<InboxGithubSource> = {}): InboxGithubSource => ({ kind: 'github', id: 'pr' + n, repo: 'acme/api', prNumber: n,
  permalink: 'https://github.com/acme/api/pull/' + n, label: 'api#' + n, ...over });
const issue: InboxLinearSource = { kind: 'linear', id: 'lin', identifier: 'CORE-488', event: 'mention', detail: 'linked in Slack', permalink: 'x', label: 'CORE-488', stateType: 'started' };
const item = (c: string, sources: InboxItemDoc['sources'], over: Partial<InboxItemDoc> = {}): InboxItemDoc => ({
  _id: id(c), title: 't', summary: 's', state: 'waiting', why: '', project: null, taskRef: null, sources, lastActivityTs: ts(1), closedAt: null, closedBy: null, ...over });
type Fact = { state: string; isDraft?: boolean; merged?: boolean; title?: string; baseRefName?: string } | null;
let batches: PollPr[][] = [];
const runner = (facts: Record<string, Fact>, cost = 1) => __prPollTest.setRunner(async prs => {
  batches.push(prs);
  const data: Record<string, unknown> = { rateLimit: { cost, remaining: 4000 } };
  prs.forEach((p, i) => { data[`p${i}`] = { pullRequest: facts[`${p.name}#${p.number}`] ?? null }; });
  return { data };
});
const src = async (c: string, kind = 'github') => (await InboxItems.findOne({ _id: id(c) }))!.sources.filter(s => s.kind === kind) as InboxGithubSource[];

beforeEach(async () => {
  await reset();
  batches = [];
  Object.assign(config, { gabbarPRReviewChannelId: REVIEW_CH, prPollMs: 60_000 });
});
afterEach(() => { __prPollTest.setRunner(null); config.gabbarPRReviewChannelId = saved.review; config.prPollMs = saved.poll; });
afterAll(teardown);

test('the batch query carries one alias per PR and passes every value as a variable', () => {
  const q = batchQuery(3);
  expect(q).toContain('p0:repository(owner:$o0,name:$n0){pullRequest(number:$k0)');
  expect(q).toContain('p2:repository(owner:$o2,name:$n2){pullRequest(number:$k2)');
  expect(q).toContain('$o2:String!,$n2:String!,$k2:Int!');
  expect(q).toContain('rateLimit{cost remaining}');
  expect(q).not.toContain('acme');
});

test('facts: merged wins, closed, draft and open map to the four states; unknown answers are dropped', () => {
  expect(factsOf({ state: 'MERGED', merged: true, title: 'a\n b' })).toEqual({ state: 'merged', title: 'a b' });
  expect(factsOf({ state: 'CLOSED' })?.state).toBe('closed');
  expect(factsOf({ state: 'OPEN', isDraft: true })?.state).toBe('draft');
  expect(factsOf({ state: 'OPEN', isDraft: false })?.state).toBe('open');
  expect(factsOf({ state: 'WEIRD' })).toBeNull();
  expect(factsOf(null)).toBeNull();
});

test('one poll reads every open PR in ONE query, writes only changes, and signals the finished item at once (DAR-534: never closes)', async () => {
  await InboxItems.insertMany([
    item('a', [slack(REVIEW_CH), pr(1206, { prState: 'open' }), issue]),               // the DAR-528 shape: merged PR, Linear still started
    item('b', [slack(REVIEW_CH), pr(1206, { prState: 'open' }), pr(7, { prState: 'open' })]),
    item('c', [slack(REVIEW_CH), pr(8)]),                                              // never fetched before: no prState yet
    item('d', [slack(REVIEW_CH), pr(9, { prState: 'merged', title: 'x', base: 'main' })]), // already final (merged into main): not polled, but the open item is signalled
    item('e', [slack(REVIEW_CH), pr(10, { prState: 'open' })], { state: 'done', closedBy: 'owner' }), // done item: not polled
  ]);
  runner({ 'api#1206': { state: 'MERGED', merged: true, title: 'Hotfix', baseRefName: 'main' } as Fact, 'api#7': { state: 'OPEN', title: 'Still open' }, 'api#8': { state: 'OPEN', isDraft: true, title: 'Draft one' } });
  const stats = await pollPrStates();
  expect(batches).toHaveLength(1);
  expect(batches[0]!.map(p => p.number).sort((x, y) => x - y)).toEqual([7, 8, 1206]);
  expect(stats).toMatchObject({ prs: 3, queries: 1, cost: 1 });
  expect(stats.signalled.sort()).toEqual([id('a'), id('d')]);
  const a = await InboxItems.findOne({ _id: id('a') });
  expect(a!.state).toBe('waiting');
  expect(a!.pendingSignals!.map(x => x.kind)).toEqual(['prs_finished']);
  expect((await src('a'))[0]).toMatchObject({ prState: 'merged', title: 'Hotfix' });
  expect((await InboxItems.findOne({ _id: id('b') }))!.state).toBe('waiting');
  expect((await src('b')).map(s => s.prState)).toEqual(['merged', 'open']);
  expect((await src('c'))[0]).toMatchObject({ prState: 'draft', title: 'Draft one' });
  expect((await InboxItems.findOne({ _id: id('e') }))!.sources[1]).toMatchObject({ prState: 'open' });
  // the same answer again changes nothing
  batches = [];
  const again = await pollPrStates();
  expect(again).toMatchObject({ changed: 0, signalled: [], prs: 2 });
  // b is signalled the moment its last PR merges
  runner({ 'api#7': { state: 'MERGED', merged: true } });
  expect((await pollPrStates()).signalled).toEqual([id('b')]);
});

test('45 open PRs take two queries; a PR gh cannot see stays as it was; a failing gh changes nothing and does not throw', async () => {
  await InboxItems.insertOne(item('a', [slack(REVIEW_CH), ...Array.from({ length: 45 }, (_, i) => pr(100 + i, { prState: 'open' }))]));
  runner({ 'api#100': { state: 'MERGED', merged: true } });
  const stats = await pollPrStates();
  expect(stats).toMatchObject({ prs: 45, queries: 2, cost: 2, changed: 1 });
  expect(batches.map(b => b.length)).toEqual([40, 5]);
  expect((await src('a')).filter(s => s.prState === 'open')).toHaveLength(44);
  __prPollTest.setRunner(async () => { throw new Error('gh exited 4'); });
  const failed = await pollPrStates();
  expect(failed).toMatchObject({ changed: 0, queries: 0, error: 'gh exited 4' });
  expect((await src('a')).filter(s => s.prState === 'open')).toHaveLength(44);
});

test('nothing to poll costs nothing: no gh call without open PR sources', async () => {
  await InboxItems.insertOne(item('a', [slack(REVIEW_CH)]));
  runner({});
  expect(await pollPrStates()).toMatchObject({ prs: 0, queries: 0, changed: 0, signalled: [] });
  expect(batches).toEqual([]);
});

test('signal rule: Linear never blocks; every finished PR set is signalled once and nothing closes; the decision reads the thread', async () => {
  const merged = pr(1, { prState: 'merged' });
  await InboxItems.insertMany([
    item('a', [slack(REVIEW_CH), merged, issue]),                 // review channel, Linear started
    item('b', [slack(OTHER_CH, ['acme/api#1']), merged]), // triage saw only review asks
    item('c', [slack(OTHER_CH), merged]),                         // "please deploy": not a review
  ]);
  runner({});
  expect((await pollPrStates()).signalled.sort()).toEqual([id('a'), id('b'), id('c')]);
  expect((await pollPrStates()).signalled).toEqual([]);
  for (const c of ['a', 'b', 'c']) expect((await InboxItems.findOne({ _id: id(c) }))!.state).toBe('waiting');
});

test('the poll timer is off at 0 and the interval is the configured one', async () => {
  const lines: string[] = [];
  config.prPollMs = 0;
  startPrPoll(l => lines.push(l))();
  expect(lines).toEqual(['pr poll off: PR_POLL_MS is 0']);
  config.prPollMs = 60_000;
  const stop = startPrPoll(l => lines.push(l));
  stop();
  expect(lines).toHaveLength(1);
});

// DAR-540: stage->main releases rewrite commits, so compare reads DIVERGED; the content fallback and the null-not-false rule
const MERGED_STAGE = { state: 'MERGED', merged: true, title: 'Fix', baseRefName: 'stage', mergedAt: '2026-11-06T20:24:54Z', mergeCommit: { oid: 'fca6be366549d149afdf80584e1c77a4ebabf4b5' } };
const resetScan = () => { __prPollTest.setCompareRunner(null); __prPollTest.setScanRunner(null); };
const inMainOf = async (c: string) => (await src(c))[0]!.inMain as boolean | null | undefined;

test('DIVERGED compare falls back to main history: found stores true, signals the release once, and stops polling; AHEAD stays false', async () => {
  await InboxItems.insertMany([item('a', [slack(REVIEW_CH), pr(2101, { prState: 'open' })]), item('b', [slack(REVIEW_CH), pr(2102, { prState: 'open' })])]);
  runner({ 'api#2101': MERGED_STAGE as Fact, 'api#2102': MERGED_STAGE as Fact });
  __prPollTest.setCompareRunner(async list => list.map((_, i) => (i === 0 ? 'DIVERGED' : 'AHEAD')));
  const scanned: number[] = [];
  __prPollTest.setScanRunner(async list => { scanned.push(...list.map(p => p.number)); return list.map(() => true); });
  try {
    await pollPrStates();
    expect(await inMainOf('a')).toBe(true);
    expect(await inMainOf('b')).toBe(false);
    expect(scanned).toEqual([2101]);
    expect((await InboxItems.findOne({ _id: id('a') }))!.pendingSignals!.some(x => x.text.includes('now in main'))).toBe(true);
    batches = [];
    await pollPrStates();
    expect(batches[0]!.map(p => p.number)).toEqual([2102]);
  } finally { resetScan(); }
});

test('DIVERGED with nothing found stores null (unknown), never false; scans are bounded and a gh failure leaves state unchanged', async () => {
  await InboxItems.insertOne(item('a', [slack(REVIEW_CH), pr(2101, { prState: 'open' })]));
  runner({ 'api#2101': MERGED_STAGE as Fact });
  __prPollTest.setCompareRunner(async list => list.map(() => 'DIVERGED'));
  let calls = 0;
  __prPollTest.setScanRunner(async list => { calls++; return list.map(() => false); });
  __prPollTest.setScanPolicy({ everyMs: 0, max: 2 });
  try {
    await pollPrStates();
    expect(await inMainOf('a')).toBe(null);
    await pollPrStates(); await pollPrStates(); await pollPrStates();
    expect(calls).toBe(2);
    expect(await inMainOf('a')).toBe(null);
    // a failing compare changes nothing
    __prPollTest.setCompareRunner(async () => { throw new Error('boom'); });
    const stats = await pollPrStates();
    expect(stats.error).toBe('boom');
    expect(await inMainOf('a')).toBe(null);
  } finally { resetScan(); }
});
