import { afterAll, afterEach, beforeEach, expect, test } from 'bun:test';
import { InboxItems, SlackInboxMeta } from '@darbar/core';
import type { InboxGithubSource, InboxItemDoc } from '@darbar/core';
import { req, reset, teardown } from './test-harness';
import { refreshPrSources } from './inbox-item-triage';
import { __triageTest } from './slack-triage';
import { addSource } from './item-sources';

const review = (reviewId: string, over: Partial<InboxGithubSource> = {}): InboxGithubSource => ({
  kind: 'github', id: 'src' + reviewId, repo: 'acme/app', prNumber: 7, reviewId, author: 'dev', state: 'COMMENTED',
  permalink: 'https://github.com/acme/app/pull/7#pullrequestreview-' + reviewId, label: 'acme/app#7 review by dev', ...over,
});
const item = (id: string, sources: InboxGithubSource[]): InboxItemDoc => ({
  _id: id, title: 't', summary: 's', state: 'with_orchestrator', why: '', project: 'DAR', taskRef: null, sources,
  lastActivityTs: '1796040000.000000', closedAt: null, closedBy: null,
});
const ID = 'e'.repeat(32);
let calls: string[] = [];
const gh = (r: { state: string; title?: string; isDraft?: boolean } | Error) => __triageTest.setGh(async url => {
  calls.push(url);
  if (r instanceof Error) throw r;
  return r;
});

beforeEach(async () => {
  await reset();
  await SlackInboxMeta.deleteMany({ _id: { $regex: '^pr:' } });
  __triageTest.reset();
  calls = [];
});
afterEach(() => __triageTest.restore());
afterAll(teardown);

test('PR sources get title and open/draft/merged/closed state, and the Desk API carries them', async () => {
  await InboxItems.insertOne(item(ID, [review('1')]));
  gh({ state: 'OPEN', title: 'Fix the\nexport  bug', isDraft: true });
  await refreshPrSources({ gh: 5, model: 0 });
  expect(calls).toEqual(['https://github.com/acme/app/pull/7']);
  const res = await req<{ sources: InboxGithubSource[] }>('GET', '/desk/items/' + ID);
  expect(res.body.sources[0]).toMatchObject({ kind: 'github', title: 'Fix the export bug', prState: 'draft', state: 'COMMENTED', reviewId: '1' });
});

test('state maps: open, merged, closed; a merged PR with a title is never fetched again', async () => {
  await InboxItems.insertOne(item(ID, [review('1')]));
  gh({ state: 'OPEN', title: 'T' });
  await refreshPrSources({ gh: 5, model: 0 });
  expect(((await InboxItems.findOne({ _id: ID }))!.sources[0] as InboxGithubSource).prState).toBe('open');
  await SlackInboxMeta.deleteMany({ _id: { $regex: '^pr:' } });
  gh({ state: 'MERGED', title: 'T' });
  await refreshPrSources({ gh: 5, model: 0 });
  expect(((await InboxItems.findOne({ _id: ID }))!.sources[0] as InboxGithubSource).prState).toBe('merged');
  calls = [];
  await refreshPrSources({ gh: 5, model: 0 });
  expect(calls).toEqual([]);
  await InboxItems.updateOne({ _id: ID }, { $set: { 'sources.0.prState': 'closed' } });
  await SlackInboxMeta.deleteMany({ _id: { $regex: '^pr:' } });
  gh({ state: 'CLOSED', title: 'T' });
  await refreshPrSources({ gh: 5, model: 0 });
  expect(((await InboxItems.findOne({ _id: ID }))!.sources[0] as InboxGithubSource).prState).toBe('closed');
});

test('a gh failure or an empty budget leaves the source alone', async () => {
  await InboxItems.insertOne(item(ID, [review('1')]));
  gh(new Error('gh exited 1'));
  await refreshPrSources({ gh: 5, model: 0 });
  gh({ state: 'OPEN', title: 'T' });
  await refreshPrSources({ gh: 0, model: 0 });
  const src = (await InboxItems.findOne({ _id: ID }))!.sources[0] as InboxGithubSource;
  expect(src.title).toBeUndefined();
  expect(src.prState).toBeUndefined();
});

test('a later review joining the PR source keeps its title and state', () => {
  const first = review('1', { title: 'T', prState: 'open' });
  const [one] = addSource([first], review('2', { state: 'APPROVED' })).sources as InboxGithubSource[];
  expect(addSource([first], review('2')).sources).toHaveLength(1);
  expect(one).toMatchObject({ title: 'T', prState: 'open', state: 'APPROVED' });
});
