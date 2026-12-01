import { afterAll, afterEach, beforeEach, expect, test } from 'bun:test';
import { config, InboxItems, SlackThreads } from '@darbar/core';
import type { InboxItemDoc, InboxSlackSource, SlackThreadDoc } from '@darbar/core';
import { req, reset, teardown } from './test-harness';
import { __summaryTest, cleanNextOwner, cleanSummary, cleanTopic, summarizeOpenItems } from './item-summaries';
import { __directoryTest } from './slack-directory';
import { itemTriagePass } from './inbox-item-triage';
import { __triageTest } from './slack-triage';

const OWNER = 'U0RAJ';
const CH = 'C0SUMM0001';
const root = '1796040000.000000';
const ts = (n: number) => `${1796040000 + n}.000000`;
const id = (c: string) => c.repeat(32);
const saved = { anthropicApiKey: config.anthropicApiKey, gabbarOwnerId: config.gabbarOwnerId };
const src = (tss: string[]): InboxSlackSource => ({ kind: 'slack', id: 's' + tss[0], conversationId: `${CH}:${root}`, channel: CH, threadTs: root, fromTs: tss[0]!, toTs: tss.at(-1)!,
  messageTs: tss, permalink: 'x', label: '#pr-reviews', participantIds: [] });
const item = (c: string, over: Partial<InboxItemDoc> = {}): InboxItemDoc => ({
  _id: id(c), title: 'Direct DM asking Raj to review worker', summary: 'Linus asked for a review', state: 'needs_you', why: 'Direct DM asking Raj', project: null, taskRef: null,
  sources: [src([ts(1), ts(2)]), { kind: 'github', id: 'g', repo: 'acme/worker', prNumber: 415, permalink: 'x', label: 'worker#415', prState: 'open', title: 'feat(users): list the tenant' }],
  lastActivityTs: ts(2), closedAt: null, closedBy: null, ...over,
});
const thread = (texts: [string, string, string][]): SlackThreadDoc => ({
  _id: `${CH}:${root}`, channel: CH, channelKind: 'channel', channelName: '#pr-reviews', threadTs: root, title: 't', participants: [],
  messages: texts.map(([user, userName, text], i) => ({ ts: ts(i + 1), user, userName, text, via: user === OWNER ? 'raj' as const : null })), messageCount: texts.length,
  lastTs: ts(texts.length), lastInboundTs: null, lastOutboundTs: null, reason: 'participant', closedAt: null, closedAtTs: null, project: null, projectSource: null,
  taskRef: null, feedbackRef: null, checkedAt: new Date(), createdAt: new Date(), updatedAt: new Date(),
});
const THREAD = thread([['U0LINUS', 'Linus', `<@${OWNER}> please review https://github.com/acme/worker/pull/415`], ['U0LINUS', 'Linus', 'cc <@U0ADA> <#C0DEV00001>']]);
const answer = (over: Record<string, unknown> = {}) => ({ topic: 'User picker PRs', summary: 'Linus wants your review on worker#415, still open', nextOwner: 'raj', ...over });
let prompts: any[] = [];
const model = (fn: (items: any[]) => Record<string, unknown>[] | Error = its => its.map(i => ({ id: i.id, ...answer() }))) =>
  async (req: { user: string }) => {
    const data = JSON.parse(req.user.split('\n')[1]!);
    prompts.push(data);
    const out = fn(data.items);
    if (out instanceof Error) throw out;
    return { text: JSON.stringify({ items: out }) };
  };

beforeEach(async () => {
  await reset();
  __summaryTest.reset();
  prompts = [];
  __directoryTest.setFetch(async (method, uid) => method === 'users.info' ? { ok: true, user: { name: 'u', profile: { display_name: uid === 'U0ADA' ? 'Ada' : 'Someone' } } } : { ok: true, channel: { name: 'dev' } });
  Object.assign(config, { anthropicApiKey: 'synthetic', gabbarOwnerId: OWNER });
  await SlackThreads.insertOne(THREAD);
});
afterEach(() => { __triageTest.restore(); __directoryTest.setFetch(null); Object.assign(config, saved); });
afterAll(teardown);

test('cleaners: topic 2-6 words and no Raj, summary one sentence of 140 characters or less with "you", owner normalised', () => {
  expect(cleanTopic('"User picker PRs."')).toBe('User picker PRs');
  expect(cleanTopic("Raj's #2111 review follow-up")).toBe('#2111 review follow-up');
  expect(cleanTopic('a b c d e f g h')).toBe('');
  expect(cleanTopic('x'.repeat(60))).toBe('');
  expect(cleanSummary("Linus wants Raj's review on worker#415")).toBe('Linus wants your review on worker#415');
  expect(cleanSummary('Linus is waiting for Raj to review')).toBe('Linus is waiting for you to review');
  expect(cleanSummary('x'.repeat(141))).toBe('');
  expect(cleanSummary('Triage says this needs a review')).toBe('');
  expect(cleanSummary('You owe Linus a review on worker#415')).toBe('You owe Linus a review on worker#415');
  expect(['Raj', 'you', 'Agent', 'orchestrator', 'None', 'Linus.', ''].map(cleanNextOwner)).toEqual(['raj', 'raj', 'agent', 'agent', 'none', 'Linus', '']);
});

test('open items get topic, summary and nextOwner from the whole item; the model sees "you", names, PR state', async () => {
  await InboxItems.insertMany([item('a'), item('b', { state: 'done' })]);
  const { stats, proposals } = await summarizeOpenItems(model() as never, { write: true });
  expect(stats).toMatchObject({ candidates: 1, written: 1, failed: 0, skipped: 0 });
  expect(proposals).toHaveLength(1);
  const doc = (await InboxItems.findOne({ _id: id('a') }))!;
  expect(doc).toMatchObject({ topic: 'User picker PRs', aiSummary: 'Linus wants your review on worker#415, still open', nextOwner: 'raj', title: 'Direct DM asking Raj to review worker', why: 'Direct DM asking Raj', summary: 'Linus asked for a review' });
  expect(doc.aiBasis).toBeTruthy();
  expect((await InboxItems.findOne({ _id: id('b') }))!.topic).toBeUndefined();
  const view = prompts[0].items[0];
  expect(view.messages[0].text).toBe('@you please review https://github.com/acme/worker/pull/415');
  expect(view.messages[1]).toMatchObject({ speaker: 'Linus', text: 'cc @Ada #dev' });
  expect(view.pullRequests).toMatchObject([{ pr: 'acme/worker#415', state: 'open', title: 'feat(users): list the tenant' }]);
  expect(view).toMatchObject({ lastSpeaker: 'Linus', previousTopic: null });
});

test('the Desk API shows topic and the living summary as summary, keeps the ask summary, title and why', async () => {
  await InboxItems.insertMany([item('a'), item('c')]);
  await summarizeOpenItems(model(its => its.filter(i => i.id === id('a')).map(i => ({ id: i.id, ...answer() }))) as never, { write: true });
  const a = (await req<any>('GET', '/desk/items/' + id('a'))).body;
  expect(a).toMatchObject({ topic: 'User picker PRs', summary: 'Linus wants your review on worker#415, still open', askSummary: 'Linus asked for a review', nextOwner: 'raj',
    title: 'Direct DM asking Raj to review worker', why: 'Direct DM asking Raj' });
  expect(typeof a.summaryAt).toBe('string');
  expect(a).not.toHaveProperty('aiSummary');
  expect(a).not.toHaveProperty('aiBasis');
  const c = (await req<any>('GET', '/desk/items/' + id('c'))).body;
  expect(c).toMatchObject({ summary: 'Linus asked for a review', askSummary: 'Linus asked for a review' });
  expect(c.topic).toBeUndefined();
});

test('regenerates only when something changed, debounced; the previous topic is offered and a re-wording keeps it', async () => {
  await InboxItems.insertOne(item('a'));
  const t0 = Date.now();
  await summarizeOpenItems(model() as never, { write: true, now: t0 });
  expect((await summarizeOpenItems(model() as never, { write: true, now: t0 + 600_000 })).stats.candidates).toBe(0);
  await SlackThreads.updateOne({ _id: THREAD._id }, { $push: { messages: { ts: ts(3), user: 'U0LINUS', userName: 'Linus', text: 'any update?', via: null } } });
  await InboxItems.updateOne({ _id: id('a') }, { $set: { 'sources.0.messageTs': [ts(1), ts(2), ts(3)], 'sources.0.toTs': ts(3) } });
  expect((await summarizeOpenItems(model() as never, { write: true, now: t0 + 30_000 })).stats.candidates).toBe(0);
  prompts = [];
  const again = await summarizeOpenItems(model(its => its.map(i => ({ id: i.id, ...answer({ topic: 'user picker prs.', summary: 'Linus is waiting on your review of worker#415' }) }))) as never, { write: true, now: t0 + 200_000 });
  expect(again.stats).toMatchObject({ candidates: 1, written: 1 });
  expect(prompts[0].items[0].previousTopic).toBe('User picker PRs');
  expect(await InboxItems.findOne({ _id: id('a') })).toMatchObject({ topic: 'User picker PRs', aiSummary: 'Linus is waiting on your review of worker#415' });
  // a PR state change alone is a change
  await InboxItems.updateOne({ _id: id('a') }, { $set: { 'sources.1.prState': 'merged' } });
  expect((await summarizeOpenItems(model() as never, { write: false, now: t0 + 400_000 })).stats.candidates).toBe(1);
});

test('a failed or invalid answer keeps the previous values and retries at most three times; budget exhaustion is not a failure', async () => {
  await InboxItems.insertOne(item('a', { topic: 'Old topic', aiSummary: 'Old summary', nextOwner: 'none' }));
  for (let n = 0; n < 5; n++) await summarizeOpenItems(model(() => new Error('boom')) as never, { write: true });
  expect(await InboxItems.findOne({ _id: id('a') })).toMatchObject({ topic: 'Old topic', aiSummary: 'Old summary', nextOwner: 'none' });
  __summaryTest.reset();
  let calls = 0;
  const bad = async () => { calls++; return { text: JSON.stringify({ items: [{ id: id('a'), topic: 'Raj Raj Raj Raj Raj Raj Raj Raj', summary: 'x'.repeat(200), nextOwner: 'raj' }] }) }; };
  for (let n = 0; n < 5; n++) await summarizeOpenItems(bad as never, { write: true });
  expect(calls).toBe(3);
  expect((await InboxItems.findOne({ _id: id('a') }))!.topic).toBe('Old topic');
  __summaryTest.reset();
  calls = 0;
  const exhausted = async () => { calls++; throw new Error('model budget exhausted'); };
  for (let n = 0; n < 5; n++) await summarizeOpenItems(exhausted as never, { write: true });
  expect(calls).toBe(5);
});

test('a dry run proposes and stores nothing', async () => {
  await InboxItems.insertOne(item('a'));
  const dry = await summarizeOpenItems(model() as never, { write: false });
  expect(dry.proposals).toHaveLength(1);
  expect(dry.stats).toMatchObject({ written: 1 });
  expect((await InboxItems.findOne({ _id: id('a') }))!.topic).toBeUndefined();
});

test('the triage cycle writes them on the shared model budget', async () => {
  await InboxItems.insertOne(item('a'));
  __triageTest.setModel(async ({ system, user }) => {
    const items = JSON.parse(user.split('\n')[1]!).items as { id: string }[];
    return system.includes('label of a Desk card')
      ? { text: JSON.stringify({ items: items.map(i => ({ id: i.id, ...answer() })) }), inputTokens: 1, outputTokens: 1 }
      : { text: JSON.stringify({ titles: items.map(i => ({ id: i.id, title: 'Worker review' })) }), inputTokens: 1, outputTokens: 1 };
  });
  await itemTriagePass(OWNER, '0');
  expect(await InboxItems.findOne({ _id: id('a') })).toMatchObject({ topic: 'User picker PRs', nextOwner: 'raj', title: 'Worker review' });
});

test('an over-long summary gets one rewrite request for just that item, in the same run', async () => {
  await InboxItems.insertMany([item('a'), item('b')]);
  const seen: string[][] = [];
  const run = async (req: { user: string }) => {
    const items = JSON.parse(req.user.split('\n')[1]!).items as { id: string; tooLong?: { chars: number } }[];
    seen.push(items.map(i => i.id + (i.tooLong ? ':long' : '')));
    return { text: JSON.stringify({ items: items.map(i => ({ id: i.id, ...answer(i.id === id('a') && !i.tooLong ? { summary: 'x'.repeat(150) } : {}) })) }) };
  };
  const { stats } = await summarizeOpenItems(run as never, { write: true });
  expect(stats).toMatchObject({ written: 2, skipped: 0 });
  expect(seen).toHaveLength(2);
  expect(seen[1]).toEqual([id('a') + ':long']);
  expect((await InboxItems.findOne({ _id: id('a') }))!.aiSummary!.length).toBeLessThanOrEqual(140);
});

// DAR-523 rework
test('a closed item shows nextOwner none, whatever it was written with; the summary stays for history', async () => {
  await InboxItems.insertMany([
    item('a', { state: 'done', closedBy: 'owner', topic: 'User picker PRs', aiSummary: 'Linus wants your review, still open', nextOwner: 'raj', aiAt: new Date() }),
    item('b', { topic: 'Open one', aiSummary: 'Waiting on you', nextOwner: 'raj', aiAt: new Date() }),
  ]);
  const done = (await req<any>('GET', '/desk/items/' + id('a'))).body;
  expect(done).toMatchObject({ state: 'done', nextOwner: 'none', topic: 'User picker PRs', summary: 'Linus wants your review, still open' });
  expect((await req<any>('GET', '/desk/items/' + id('b'))).body.nextOwner).toBe('raj');
  const { closeOwnerSweep } = await import('./item-summaries');
  expect(await closeOwnerSweep({ write: false })).toBe(1);
  expect((await InboxItems.findOne({ _id: id('a') }))!.nextOwner).toBe('raj');
  expect(await closeOwnerSweep({ write: true })).toBe(1);
  expect(await closeOwnerSweep({ write: true })).toBe(0);
  expect(await InboxItems.findOne({ _id: id('a') })).toMatchObject({ nextOwner: 'none', aiSummary: 'Linus wants your review, still open' });
  expect((await InboxItems.findOne({ _id: id('b') }))!.nextOwner).toBe('raj');
});

test('a failed rewrite keeps the valid first-pass answers of the rest of the batch and only costs the long item a try', async () => {
  await InboxItems.insertMany([item('a'), item('b'), item('c')]);
  let calls = 0;
  const run = async (req: { user: string }) => {
    calls++;
    const items = JSON.parse(req.user.split('\n')[1]!).items as { id: string }[];
    if (calls > 1) throw new Error('boom');
    return { text: JSON.stringify({ items: items.map(i => ({ id: i.id, ...answer(i.id === id('b') ? { summary: 'x'.repeat(150) } : { topic: i.id === id('a') ? 'User picker PRs' : 'Other work' }) })) }) };
  };
  const { stats } = await summarizeOpenItems(run as never, { write: true });
  expect(calls).toBe(2);
  expect(stats).toMatchObject({ written: 2, failed: 0, skipped: 1 });
  expect((await InboxItems.findOne({ _id: id('a') }))!.topic).toBe('User picker PRs');
  expect((await InboxItems.findOne({ _id: id('c') }))!.topic).toBe('Other work');
  expect((await InboxItems.findOne({ _id: id('b') }))!.topic).toBeUndefined();
  for (let n = 0; n < 4; n++) await summarizeOpenItems(run as never, { write: true });
  // a and c are written (same basis, never retried); b alone keeps being retried, capped at three tries
  expect(calls).toBeLessThanOrEqual(2 + 2 * 2);
});

test('budget exhaustion during the rewrite still applies the first-pass answers and stops without counting a try', async () => {
  await InboxItems.insertMany([item('a'), item('b')]);
  let calls = 0;
  const run = async (req: { user: string }) => {
    calls++;
    const items = JSON.parse(req.user.split('\n')[1]!).items as { id: string }[];
    if (calls > 1) throw new Error('model budget exhausted');
    return { text: JSON.stringify({ items: items.map(i => ({ id: i.id, ...answer(i.id === id('b') ? { summary: 'x'.repeat(150) } : {}) })) }) };
  };
  expect((await summarizeOpenItems(run as never, { write: true })).stats.written).toBe(1);
  expect((await InboxItems.findOne({ _id: id('a') }))!.topic).toBe('User picker PRs');
  for (let n = 0; n < 4; n++) await summarizeOpenItems(run as never, { write: true });
  expect(calls).toBeGreaterThan(5); // not capped: exhaustion is not a failure
});

test('topics are 2 to 6 words', () => {
  expect(cleanTopic('Waitlist')).toBe('');
  expect(cleanTopic('User picker')).toBe('User picker');
  expect(cleanTopic('One two three four five six')).toBe('One two three four five six');
  expect(cleanTopic('One two three four five six seven')).toBe('');
  expect(cleanTopic("Raj's call")).toBe('');
});
