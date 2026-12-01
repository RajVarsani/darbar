import { afterAll, afterEach, beforeEach, expect, test } from 'bun:test';
import { config, InboxItems, SlackThreads } from '@darbar/core';
import type { InboxGithubSource, InboxItemDoc, InboxLinearSource, InboxSlackSource, SlackThreadDoc } from '@darbar/core';
import { req, reset, teardown } from './test-harness';
import { mentionSources, prsFinished } from './item-sources';
import { syncMentionSources, itemKey } from './inbox-items';
import { __autocloseTest, signalFinishedPrs } from './item-autoclose';
import { __decideTest } from './item-decide';
import { itemTriagePass } from './inbox-item-triage';
import { __triageTest } from './slack-triage';
import { setLinearClient } from './linear-sync';
import type { LinearClient } from './linear';

const owner = 'U0RAJ';
const channel = 'C0LINKS001';
const root = '1796040000.000000';
const ts = (n: number) => `${1796040000 + n}.000000`;
const saved = { anthropicApiKey: config.anthropicApiKey, gabbarOwnerId: config.gabbarOwnerId };
const id = (c: string) => c.repeat(32);
const slackSource = (messageTs: string[], reviewPrs: string[] | null = ['acme/api#1']): InboxSlackSource => ({
  kind: 'slack', id: itemKey('s', ...messageTs), conversationId: channel + ':' + root, channel, threadTs: root,
  fromTs: messageTs[0]!, toTs: messageTs.at(-1)!, messageTs, permalink: 'https://x', label: '#pr-reviews', participantIds: ['U0OTHER'], ...(reviewPrs ? { reviewPrs } : {}),
});
const pr = (n: number, over: Partial<InboxGithubSource> = {}): InboxGithubSource => ({
  kind: 'github', id: itemKey('pr', String(n)), repo: 'acme/api', prNumber: n, permalink: 'https://github.com/acme/api/pull/' + n, label: 'api#' + n, ...over,
});
const issue = (identifier: string, over: Partial<InboxLinearSource> = {}): InboxLinearSource => ({
  kind: 'linear', id: itemKey('lin', identifier), identifier, event: 'mention', detail: 'linked in Slack', permalink: 'https://linear.app/issue/' + identifier, label: identifier, ...over,
});
const item = (c: string, sources: InboxItemDoc['sources'], over: Partial<InboxItemDoc> = {}): InboxItemDoc => ({
  _id: id(c), title: c, summary: c, state: 'waiting', why: 'Waiting on others', project: null, taskRef: null, sources,
  lastActivityTs: ts(1), closedAt: null, closedBy: null, ...over,
});
const thread = (texts: string[]): SlackThreadDoc => ({
  _id: channel + ':' + root, channel, channelKind: 'channel', channelName: '#pr-reviews', threadTs: root, title: 't',
  participants: [{ id: 'U0OTHER', name: 'Ada' }], messages: texts.map((text, i) => ({ ts: ts(i + 1), user: 'U0OTHER', userName: 'Ada', text, via: null })),
  messageCount: texts.length, lastTs: ts(texts.length), lastInboundTs: ts(texts.length), lastOutboundTs: null, reason: 'participant',
  closedAt: null, closedAtTs: null, project: null, projectSource: null, taskRef: null, feedbackRef: null, itemTriage: { through: ts(texts.length) },
  checkedAt: new Date(), createdAt: new Date(), updatedAt: new Date(),
});
const SLACK_TEXT = '<@U0A> <@U0B>\n\n<https://github.com/Acme/api/pull/1202|github.com/Acme/api/pull/1202>\n<https://github.com/Acme/worker/pull/426|github.com/Acme/worker/pull/426>\n\n<https://linear.app/acme/issue/CORE-477/crm-fact-push-run-writes-in-para|CORE-477>';

beforeEach(async () => {
  await reset();
  __triageTest.reset();
  __autocloseTest.reset();
  setLinearClient(null);
  Object.assign(config, { anthropicApiKey: '', gabbarOwnerId: owner });
});
afterEach(() => { __triageTest.restore(); setLinearClient(null); Object.assign(config, saved); });
afterAll(teardown);

test('link extraction: plain and angle-bracket Slack links, PRs and Linear issues, deduped, nothing else', () => {
  const found = mentionSources([SLACK_TEXT, 'again https://github.com/Acme/api/pull/1202/files and https://linear.app/acme/issue/core-477.']);
  expect(found.map(s => [s.kind, s.kind === 'github' ? s.repo + '#' + s.prNumber : s.identifier])).toEqual([
    ['github', 'acme/api#1202'], ['github', 'acme/worker#426'], ['linear', 'CORE-477'],
  ]);
  expect(found[0]).toMatchObject({ permalink: 'https://github.com/acme/api/pull/1202', label: 'acme/api#1202' });
  expect(mentionSources(['https://github.com/a/b/issues/3 https://github.com/a/b/commit/abc https://notgithub.com/a/b/pull/1 https://linear.app/x/project/foo-1'])).toEqual([]);
  expect(mentionSources(Array.from({ length: 50 }, (_, i) => `https://github.com/a/b/pull/${i + 1}`))).toHaveLength(30);
});

test('the CRM fact push thread: api PR already a source, the worker PR and the Linear issue are added once', async () => {
  const review = pr(1202, { reviewId: '6117816322', author: 'dev', state: 'APPROVED' });
  await InboxItems.insertOne(item('a', [slackSource([ts(1)]), review]));
  await SlackThreads.insertOne(thread([SLACK_TEXT]));
  expect(await syncMentionSources(id('a'))).toBe(2);
  expect(await syncMentionSources(id('a'))).toBe(0);
  const sources = (await InboxItems.findOne({ _id: id('a') }))!.sources;
  expect(sources.map(s => s.kind)).toEqual(['slack', 'github', 'github', 'linear']);
  expect(sources[1]).toMatchObject({ prNumber: 1202, reviewId: '6117816322', state: 'APPROVED' });
  expect(sources[2]).toMatchObject({ repo: 'acme/worker', prNumber: 426 });
});

test('Gabbar intake links the PRs and issues in the message, and a later reply adds more', async () => {
  const base = { channel, channelType: 'channel', senderId: owner, senderName: 'Raj' };
  const first = await req<{ id: string }>('POST', '/desk/gabbar', { ...base, ts: root, text: 'review https://github.com/Acme/api/pull/1202' });
  await req('POST', '/desk/gabbar', { ...base, ts: ts(2), threadTs: root, text: 'and <https://linear.app/acme/issue/CORE-477/x|CORE-477>' });
  const kinds = (await InboxItems.findOne({ _id: first.body.id }))!.sources.map(s => s.kind);
  expect(kinds.sort()).toEqual(['github', 'linear', 'slack']);
});

test('close rule: every PR merged or closed; a Linear issue never blocks it', () => {
  expect(prsFinished([pr(1, { prState: 'merged' }), pr(2, { prState: 'closed' })])).toBe(true);
  expect(prsFinished([pr(1, { prState: 'merged' }), pr(2, { prState: 'open' })])).toBe(false);
  expect(prsFinished([pr(1, { prState: 'merged' }), pr(2, { prState: 'draft' })])).toBe(false);
  expect(prsFinished([pr(1)])).toBe(false);
  expect(prsFinished([slackSource([ts(1)])])).toBe(false);
  expect(prsFinished([pr(1, { prState: 'merged' }), issue('CORE-1', { stateType: 'started' })])).toBe(true);
  expect(prsFinished([pr(1, { prState: 'merged' }), issue('CORE-1')])).toBe(true);
  expect(prsFinished([pr(1, { prState: 'merged' }), issue('CORE-1', { stateType: 'completed' }), issue('CORE-2', { stateType: 'canceled' })])).toBe(true);
  expect(prsFinished([pr(1, { prState: 'open' }), issue('CORE-1', { stateType: 'completed' })])).toBe(false);
});

test('an item whose PRs are all merged is signalled once per PR set; open and task-linked items are not; nothing closes (DAR-534)', async () => {
  const merged = [pr(1, { prState: 'merged' }), pr(2, { prState: 'merged' })];
  await InboxItems.insertMany([
    item('a', [slackSource([ts(1)]), ...merged]),
    item('b', [slackSource([ts(1)]), pr(1, { prState: 'merged' }), pr(3, { prState: 'open' })]),
    item('c', [slackSource([ts(1)]), ...merged], { state: 'with_orchestrator', taskRef: 'DAR-9', project: 'DAR' }),
    item('d', [slackSource([ts(1)]), pr(1, { prState: 'merged' }), issue('CORE-5', { stateType: 'started' })]),
    item('f', [slackSource([ts(1)]), pr(1, { prState: 'merged' }), pr(3, { prState: 'draft' }), issue('CORE-6', { stateType: 'completed' })]),
    item('e', [slackSource([ts(1)], null), ...merged]),
  ]);
  expect((await signalFinishedPrs()).sort()).toEqual([id('a'), id('d'), id('e')]);
  expect(await InboxItems.findOne({ _id: id('a') })).toMatchObject({ state: 'waiting', prSignaledFor: ['acme/api#1', 'acme/api#2'] });
  expect((await InboxItems.findOne({ _id: id('a') }))!.pendingSignals![0]).toMatchObject({ kind: 'prs_finished' });
  for (const c of ['a', 'b', 'c', 'd', 'e', 'f']) expect((await InboxItems.findOne({ _id: id(c) }))!.state).not.toBe('done');
  expect(await signalFinishedPrs()).toEqual([]);
  await InboxItems.updateOne({ _id: id('a') }, { $push: { sources: pr(9, { prState: 'merged' }) } });
  expect(await signalFinishedPrs()).toEqual([id('a')]);
});

test('the triage cycle fills PR state from gh, signals, and the central decision closes the finished item (never posts)', async () => {
  const posts: string[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: unknown) => { posts.push(String(input)); return new Response('{}'); }) as typeof fetch;
  __decideTest.setDebounce(0);
  Object.assign(config, { anthropicApiKey: 'synthetic-fixture' });
  try {
    await InboxItems.insertOne(item('a', [slackSource([ts(1)]), pr(1202), pr(426, { repo: 'acme/worker' })]));
    __triageTest.setGh(async () => ({ state: 'MERGED', title: 'Fix', isDraft: false }));
    const asked: string[] = [];
    __triageTest.setModel(async ({ system, user }) => {
      if (!system.startsWith('You are the one triage')) return { text: '{"items":[]}', inputTokens: 1, outputTokens: 1 };
      const data = JSON.parse(user.split('\n')[1]!);
      asked.push(...data.items.flatMap((i: { signals: { kind: string }[] }) => i.signals.map(x => x.kind)));
      return { text: JSON.stringify({ items: data.items.map((i: { id: string }) => ({ id: i.id, action: 'done', openAsk: false, owedAsk: null, doneWhen: null, raisedBy: 'teammate', doneWhenCheck: 'No done-when given', reason: 'Both PRs merged; the review is done', nextOwner: 'none' })) }), inputTokens: 1, outputTokens: 1 };
    });
    const stub = { issueByIdentifier: async () => ({ stateType: 'completed' }) } as unknown as LinearClient;
    setLinearClient(stub);
    await InboxItems.updateOne({ _id: id('a') }, { $push: { sources: issue('CORE-477') } });
    await itemTriagePass(owner, '0');
    expect(asked).toContain('prs_finished');
    const a = await InboxItems.findOne({ _id: id('a') });
    expect(a).toMatchObject({ state: 'done', why: 'Both PRs merged; the review is done', closedBy: 'triage' });
    expect(a!.decisions!.at(-1)).toMatchObject({ by: 'decide', action: 'done', applied: true });
    expect(a!.pendingSignals).toEqual([]);
    expect(posts).toEqual([]);
  } finally { globalThis.fetch = realFetch; __decideTest.restore(); }
});
