import { afterAll, afterEach, beforeEach, expect, test } from 'bun:test';
import { config, InboxItems, SlackThreads } from '@darbar/core';
import type { InboxItemDoc, SlackThreadDoc } from '@darbar/core';
import { reset, teardown } from './test-harness';
import { __titleTest, cleanTitle, titleOpenItems, TITLE_MAX } from './item-titles';
import { itemTriagePass } from './inbox-item-triage';
import { __triageTest } from './slack-triage';

const owner = 'U0RAJ';
const saved = { anthropicApiKey: config.anthropicApiKey, gabbarOwnerId: config.gabbarOwnerId };
const id = (c: string) => c.repeat(32);
const item = (c: string, over: Partial<InboxItemDoc> = {}): InboxItemDoc => ({
  _id: id(c), title: 'Direct DM asking Raj to join a call right away; no existing item covers it.', summary: 'Ken wants Raj on a call',
  state: 'needs_routing', why: 'Direct DM asking Raj to join a call right away', project: null, taskRef: null, sources: [],
  lastActivityTs: '1796040000.000000', closedAt: null, closedBy: null, ...over,
});
const reply = (titles: Record<string, string>) => async () => ({ text: JSON.stringify({ titles: Object.entries(titles).map(([i, title]) => ({ id: i, title })) }) });

beforeEach(async () => {
  await reset();
  __titleTest.reset();
  __triageTest.reset();
  Object.assign(config, { anthropicApiKey: 'synthetic-fixture', gabbarOwnerId: owner });
});
afterEach(() => { __triageTest.restore(); Object.assign(config, saved); });
afterAll(teardown);

test('cleanTitle keeps a short noun phrase: no Raj, no trailing period, at most 60 characters', () => {
  expect(cleanTitle("Join Ken's call.")).toBe("Join Ken's call");
  expect(cleanTitle('"Case upload OCR"')).toBe('Case upload OCR');
  expect(cleanTitle('Raj to join the website launch call')).toBe('to join the website launch call');
  expect(cleanTitle("Raj's #2111 review follow-up")).toBe('#2111 review follow-up');
  const long = cleanTitle('Direct DM asking someone to join a call right away; no existing item covers it');
  expect(long.length).toBeLessThanOrEqual(TITLE_MAX);
  expect(long.endsWith(' ')).toBe(false);
  expect(cleanTitle('   \n ')).toBe('');
  expect(cleanTitle(42)).toBe('');
});

test('open items without a short title are titled in batches; done and titled items are left alone', async () => {
  await InboxItems.insertMany([item('a'), item('b'), item('c', { state: 'done' }), item('d', { titled: true, title: 'Kept' })]);
  let calls = 0;
  const run = async (req: { user: string }) => {
    calls++;
    const ids = (JSON.parse(req.user.split('\n')[1]!).items as { id: string }[]).map(i => i.id).sort();
    expect(ids).toEqual([id('a'), id('b')]);
    return { text: JSON.stringify({ titles: [{ id: id('a'), title: "Join Ken's call." }, { id: id('b'), title: 'Case upload OCR' }] }) };
  };
  const { stats } = await titleOpenItems(run as never, { write: true });
  expect(calls).toBe(1);
  expect(stats).toMatchObject({ candidates: 2, titled: 2, failed: 0 });
  expect(await InboxItems.findOne({ _id: id('a') })).toMatchObject({ title: "Join Ken's call", titled: true, why: 'Direct DM asking Raj to join a call right away' });
  expect((await InboxItems.findOne({ _id: id('c') }))!.title).toContain('Direct DM');
  expect((await InboxItems.findOne({ _id: id('d') }))!.title).toBe('Kept');
});

test('a dry run proposes titles and stores nothing; bad answers are skipped and retried at most three times', async () => {
  await InboxItems.insertMany([item('a'), item('b')]);
  const dry = await titleOpenItems(reply({ [id('a')]: 'Join Ken call' }) as never, { write: false });
  expect(dry.proposals).toEqual([{ id: id('a'), was: item('a').title, title: 'Join Ken call' }]);
  expect(dry.stats).toMatchObject({ candidates: 2, titled: 1, skipped: 1 });
  expect((await InboxItems.findOne({ _id: id('a') }))!.titled).toBeUndefined();
  let calls = 0;
  const bad = async () => { calls++; return { text: 'not json' }; };
  for (let n = 0; n < 5; n++) await titleOpenItems(bad as never, { write: true });
  expect(calls).toBe(3);
});

test('a new item from triage stores the short title, and the cycle titles the other open items', async () => {
  await InboxItems.insertOne(item('e'));
  const ts = (n: number) => `${1796040000 + n}.000000`;
  await SlackThreads.insertOne({
    _id: 'D0TITLES:dm', channel: 'D0TITLES', channelKind: 'im', channelName: 'Ada', threadTs: null, title: 't',
    participants: [{ id: 'U0OTHER', name: 'Ada' }], messages: [{ ts: ts(1), user: 'U0OTHER', userName: 'Ada', text: 'Can you send the export?', via: null }],
    messageCount: 1, lastTs: ts(1), lastInboundTs: ts(1), lastOutboundTs: null, reason: 'dm', closedAt: null, closedAtTs: null,
    project: null, projectSource: null, taskRef: null, feedbackRef: null, checkedAt: new Date(), createdAt: new Date(), updatedAt: new Date(),
  } as SlackThreadDoc);
  __triageTest.setModel(async ({ system, user }) => system.includes('Write a short title')
    ? { text: JSON.stringify({ titles: JSON.parse(user.split('\n')[1]!).items.map((i: { id: string }) => ({ id: i.id, title: 'Join call' })) }), inputTokens: 1, outputTokens: 1 }
    : { text: JSON.stringify({ groups: [{ messages: [1], action: 'new', itemId: null, title: 'Send the export.', summary: 'Ada asks for the export', state: 'needs_you', why: 'You owe Ada the export', project: null, taskRef: null }] }), inputTokens: 1, outputTokens: 1 });
  await itemTriagePass(owner, '0');
  const items = await InboxItems.find({}).toArray();
  expect(items.map(i => [i.title, i.titled]).sort()).toEqual([['Join call', true], ['Send the export', true]]);
});
