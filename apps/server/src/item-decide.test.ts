// DAR-534: one central decision owns every state change of a Desk item; rules are signals. Stubbed model, scratch db.
// Self-contained on purpose (only pre-DAR-534 imports), so the same file runs against the old rule paths and fails there.
import { afterAll, afterEach, beforeEach, expect, test } from 'bun:test';
import { config, InboxItems, SlackThreads } from '@darbar/core';
import type { InboxItemDoc, InboxSlackSource, SlackInboxMessage, SlackThreadDoc } from '@darbar/core';
import { req, reset, teardown, deskReq } from './test-harness';
import { itemTriagePass } from './inbox-item-triage';
import { itemKey } from './inbox-items';
import { __triageTest } from './slack-triage';

const RAJ = 'U0RAJ', ALAN = 'U0ALAN';
const CH = 'C0DECIDE01';
const root = '1796040000.000000';
const ts = (n: number) => `${1796040000 + n}.000000`;
const ID = 'a'.repeat(32);
const conv = `${CH}:${root}`;
const saved = { anthropicApiKey: config.anthropicApiKey, gabbarOwnerId: config.gabbarOwnerId, slackInboxTriagePerCycle: config.slackInboxTriagePerCycle };
const msg = (n: number, user: string, name: string, text: string, over: Partial<SlackInboxMessage> = {}): SlackInboxMessage =>
  ({ ts: ts(n), user, userName: name, text, via: user === RAJ ? 'raj' : null, ...over });
const slack = (messages: SlackInboxMessage[], over: Partial<InboxSlackSource> = {}): InboxSlackSource => ({
  kind: 'slack', id: itemKey('s', conv), conversationId: conv, channel: CH, threadTs: root, fromTs: messages[0]!.ts, toTs: messages.at(-1)!.ts,
  messageTs: messages.map(m => m.ts), sourceMessages: messages, permalink: 'https://x', label: '#app-feedback', participantIds: [ALAN], ...over,
});
const item = (sources: InboxItemDoc['sources'], over: Partial<InboxItemDoc> = {}): InboxItemDoc => ({
  _id: ID, title: 'JPEG case upload support', summary: 's', state: 'needs_you', why: 'You owe the OCR follow-up', project: null, taskRef: null,
  sources, lastActivityTs: (sources[0] as InboxSlackSource).toTs, closedAt: null, closedBy: null, ...over,
});
const thread = (messages: SlackInboxMessage[]): SlackThreadDoc => ({
  _id: conv, channel: CH, channelKind: 'channel', channelName: '#app-feedback', threadTs: root, title: 't',
  participants: [{ id: ALAN, name: 'Alan' }], messages, messageCount: messages.length, lastTs: messages.at(-1)!.ts,
  lastInboundTs: messages.at(-1)!.ts, lastOutboundTs: null, reason: 'participant', closedAt: null, closedAtTs: null,
  project: null, projectSource: null, taskRef: null, feedbackRef: null, itemTriage: { through: messages.at(-1)!.ts },
  checkedAt: new Date(), createdAt: new Date(), updatedAt: new Date(),
});

type Answer = { action: string; openAsk: boolean; reason: string; nextOwner: string };
/** The stubbed central decision. Grouping calls (none expected here) get no groups. */
function decide(answer: Answer) {
  const asked: { id: string; signals: { kind: string; text: string }[] }[] = [];
  __triageTest.setModel(async ({ system, user }) => {
    const data = JSON.parse(user.split('\n')[1]!);
    if (system.startsWith('You are the one triage')) {
      asked.push(...data.items);
      return { text: JSON.stringify({ items: data.items.map((i: { id: string }) => ({ id: i.id, owedAsk: null, doneWhen: null, raisedBy: 'teammate', doneWhenCheck: 'No done-when given', ...answer })) }), inputTokens: 1, outputTokens: 1 };
    }
    return { text: JSON.stringify(system.includes('join is the default') ? { groups: [] } : { items: [] }), inputTokens: 1, outputTokens: 1 };
  });
  return asked;
}

beforeEach(async () => {
  await reset();
  __triageTest.reset();
  Object.assign(config, { anthropicApiKey: 'synthetic-fixture', gabbarOwnerId: RAJ, slackInboxTriagePerCycle: 20 });
});
afterEach(() => { __triageTest.restore(); __triageTest.reset(); Object.assign(config, saved); });
afterAll(teardown);

test('a reaction alone does not close an item whose last message still asks Raj something (the JPEG case)', async () => {
  const messages = [
    msg(1, 'U0HEDY', 'Hedy', `think easy to add <@${RAJ}> can you raise PR?`),
    msg(2, RAJ, 'Raj', 'then ocr with existing pipeline should do'),
    msg(3, ALAN, 'Alan', `<@${RAJ}> keep me posted :heart:`),
  ];
  await InboxItems.insertOne(item([slack(messages)]));
  await SlackThreads.insertOne(thread(messages));
  // Raj reacts to Alan's last message; even a model that wrongly says done cannot close it
  await SlackThreads.updateOne({ _id: conv, 'messages.ts': ts(3) }, { $set: { 'messages.$.reactions': [{ name: 'heart', users: [RAJ] }] } });
  const asked = decide({ action: 'done', openAsk: false, reason: 'You reacted', nextOwner: 'none' });
  await itemTriagePass(RAJ, '0');
  const doc = (await InboxItems.findOne({ _id: ID }))!;
  expect(doc.state).toBe('needs_you');
  expect(doc.why).toBe('You owe the OCR follow-up');
  expect(asked.map(a => a.signals.map(s => s.kind))).toEqual([['reaction']]);
  expect(doc.decisions?.at(-1)).toMatchObject({ action: 'done', applied: false, refused: 'The last message still asks you something' });
});

test('all PRs merged closes a pure review request, through the decision and with its reason', async () => {
  const link = '<https://github.com/acme/app/pull/5|acme/app#5>';
  const messages = [msg(1, ALAN, 'Alan', `Can you review ${link} please?`)];
  await InboxItems.insertOne(item([
    slack(messages, { reviewPrs: ['acme/app#5'] }),
    { kind: 'github', id: itemKey('pr', 'acme/app#5'), repo: 'acme/app', prNumber: 5, permalink: 'https://github.com/acme/app/pull/5', label: 'acme/app#5', prState: 'merged', title: 'Fix' },
  ], { title: 'Review acme/app#5', why: 'Alan wants your review' }));
  await SlackThreads.insertOne(thread(messages));
  __triageTest.setGh(async () => ({ state: 'MERGED', title: 'Fix', isDraft: false }));
  const asked = decide({ action: 'done', openAsk: false, reason: 'acme/app#5 merged; the review request is answered', nextOwner: 'none' });
  await itemTriagePass(RAJ, '0');
  const doc = (await InboxItems.findOne({ _id: ID }))!;
  expect(asked[0]?.signals.map(s => s.kind)).toContain('prs_finished');
  expect(doc).toMatchObject({ state: 'done', why: 'acme/app#5 merged; the review request is answered', nextOwner: 'none' });
  expect(doc.decisions?.at(-1)).toMatchObject({ by: 'decide', action: 'done', applied: true });
});

test('a manual Desk Done wins over an AI reopen until someone else writes', async () => {
  const messages = [msg(1, ALAN, 'Alan', 'Can you add JPEG support?'), msg(2, RAJ, 'Raj', 'shipped')];
  await InboxItems.insertOne(item([slack(messages)]));
  await SlackThreads.insertOne(thread(messages));
  expect((await deskReq('PATCH', `/inbox/items/${ID}`, { done: 'true' })).status).toBe(200);
  // Raj's own later message in the thread (via Gabbar) is not a reason to undo his Done
  const raj = await req('POST', '/desk/gabbar', { channel: CH, channelType: 'channel', ts: ts(4), threadTs: root, senderId: RAJ, senderName: 'Raj', text: 'fyi the build is out' });
  expect(raj.status).toBe(200);
  decide({ action: 'needs_you', openAsk: true, reason: 'Reopen', nextOwner: 'raj' });
  await itemTriagePass(RAJ, '0');
  let doc = (await InboxItems.findOne({ _id: ID }))!;
  expect(doc).toMatchObject({ state: 'done', closedBy: 'owner', why: 'You marked it done' });
  expect(doc.decisions?.at(-1)).toMatchObject({ action: 'needs_you', applied: false, refused: 'You marked it done in the Desk; nobody wrote since' });
  // a new message from Alan after the mark lets the decision reopen it
  await req('POST', '/desk/gabbar', { channel: CH, channelType: 'channel', ts: ts(5), threadTs: root, senderId: ALAN, senderName: 'Alan', text: 'PNG too?' });
  decide({ action: 'needs_you', openAsk: true, reason: 'Alan asks about PNG', nextOwner: 'raj', owedAsk: 'PNG too?' } as never);
  await itemTriagePass(RAJ, '0');
  doc = (await InboxItems.findOne({ _id: ID }))!;
  expect(doc).toMatchObject({ state: 'needs_you', why: 'Alan asks about PNG', closedBy: null });
});

test('a failed or invalid decision changes nothing and keeps the signal for the next cycle', async () => {
  const messages = [msg(1, ALAN, 'Alan', 'Can you review <https://github.com/acme/app/pull/5|acme/app#5>?')];
  await InboxItems.insertOne(item([slack(messages, { reviewPrs: ['acme/app#5'] }),
    { kind: 'github', id: itemKey('pr', 'acme/app#5'), repo: 'acme/app', prNumber: 5, permalink: 'https://github.com/acme/app/pull/5', label: 'acme/app#5', prState: 'merged' }]));
  await SlackThreads.insertOne(thread(messages));
  __triageTest.setGh(async () => ({ state: 'MERGED' }));
  __triageTest.setModel(async () => { throw new Error('overloaded'); });
  await itemTriagePass(RAJ, '0');
  const doc = (await InboxItems.findOne({ _id: ID }))!;
  expect(doc.state).toBe('needs_you');
  expect(doc.pendingSignals?.map(s => s.kind)).toEqual(['prs_finished']);
});

test('DAR-537: while Raj\'s Desk Reopen stands, no AI state change applies (waiting then done), until someone else writes', async () => {
  const messages = [msg(1, ALAN, 'Alan', 'Can you add JPEG support?'), msg(2, RAJ, 'Raj', 'shipped')];
  await InboxItems.insertOne(item([slack(messages)], { state: 'done', closedBy: 'triage', closedAt: new Date() }));
  await SlackThreads.insertOne(thread(messages));
  expect((await deskReq('PATCH', `/inbox/items/${ID}`, { done: 'false' })).status).toBe(200);
  const signal = () => InboxItems.updateOne({ _id: ID }, { $push: { pendingSignals: { kind: 'linear', text: 'CORE-1 moved', at: new Date(0) } } } as never);
  await signal();
  decide({ action: 'waiting', openAsk: false, reason: 'Waiting on Alan', nextOwner: 'Alan' });
  await itemTriagePass(RAJ, '0');
  await signal();
  decide({ action: 'done', openAsk: false, reason: 'Shipped', nextOwner: 'none' });
  await itemTriagePass(RAJ, '0');
  let doc = (await InboxItems.findOne({ _id: ID }))!;
  expect(doc).toMatchObject({ state: 'needs_you', why: 'You reopened it', reopenedAtTs: ts(2) });
  expect(doc.decisions?.map(d => [d.action, d.applied])).toEqual([['waiting', false], ['done', false]]);
  await req('POST', '/desk/gabbar', { channel: CH, channelType: 'channel', ts: ts(5), threadTs: root, senderId: ALAN, senderName: 'Alan', text: 'thanks, all good' });
  await itemTriagePass(RAJ, '0');
  doc = (await InboxItems.findOne({ _id: ID }))!;
  expect(doc).toMatchObject({ state: 'done', why: 'Shipped' });
});

test('DAR-537: one item per decision call, and a reaction on a fresh message is not signalled again after grouping', async () => {
  const messages = [msg(1, ALAN, 'Alan', 'Can you add JPEG support?')];
  await InboxItems.insertOne(item([slack(messages)]));
  await InboxItems.insertOne({ ...item([slack(messages, { id: itemKey('other'), conversationId: 'C0OTHER:1', channel: 'C0OTHER' })]), _id: 'b'.repeat(32) });
  await SlackThreads.insertOne(thread(messages));
  for (const id of [ID, 'b'.repeat(32)]) await InboxItems.updateOne({ _id: id }, { $push: { pendingSignals: { kind: 'linear', text: 'moved', at: new Date(0) } } } as never);
  const calls: number[] = [];
  const signals: string[] = [];
  __triageTest.setModel(async ({ system, user }) => {
    const data = JSON.parse(user.split('\n')[1]!);
    if (system.startsWith('You are the one triage')) {
      calls.push(data.items.length);
      signals.push(...data.items.flatMap((i: { signals: { kind: string }[] }) => i.signals.map(s => s.kind)));
      return { text: JSON.stringify({ items: data.items.map((i: { id: string }) => ({ id: i.id, action: 'keep', openAsk: true, owedAsk: null, doneWhen: null, raisedBy: 'teammate', doneWhenCheck: 'No done-when given', reason: 'Still owed', nextOwner: 'raj' })) }), inputTokens: 1, outputTokens: 1 };
    }
    if (system.includes('join is the default')) {
      return { text: JSON.stringify({ groups: [{ messages: [1], action: 'join', itemId: ID, title: null, summary: null, state: 'needs_you', why: 'Alan asks again', project: null, taskRef: null }] }), inputTokens: 1, outputTokens: 1 };
    }
    return { text: '{"items":[]}', inputTokens: 1, outputTokens: 1 };
  });
  await itemTriagePass(RAJ, '0');
  expect(calls).toEqual([1, 1]);
  // a fresh message Raj reacted to goes to grouping with its reaction; the next pass must not raise a reaction signal for it
  await SlackThreads.updateOne({ _id: conv }, { $push: { messages: msg(3, ALAN, 'Alan', 'any news?', { reactions: [{ name: 'heart', users: [RAJ] }] }) }, $inc: { messageCount: 1 }, $set: { lastTs: ts(3) } } as never);
  await itemTriagePass(RAJ, '0');
  await itemTriagePass(RAJ, '0');
  expect(signals).not.toContain('reaction');
});

test('DAR-537: the Desk list leaves out the decision log and pending signals; the item read carries them', async () => {
  const messages = [msg(1, ALAN, 'Alan', 'Can you add JPEG support?')];
  await InboxItems.insertOne(item([slack(messages)], {
    decisions: [{ at: new Date(), by: 'decide', action: 'keep', from: 'needs_you', to: 'needs_you', reason: 'Still owed', nextOwner: 'raj', signals: [], applied: true }],
    pendingSignals: [{ kind: 'linear', text: 'moved', at: new Date() }],
  }));
  const list = (await req<any>('GET', '/desk/items')).body.items[0];
  expect(list.decisions).toBeUndefined();
  expect(list.pendingSignals).toBeUndefined();
  const one = (await req<any>('GET', `/desk/items/${ID}`)).body;
  expect(one.decisions).toHaveLength(1);
  expect(one.pendingSignals).toHaveLength(1);
});

test('cbbac55c: no reopen without a concrete ask still owed in the thread, and never against a summary that says nothing is needed', async () => {
  const KEN = 'U0KEN';
  const messages = [
    msg(1, KEN, 'Ken', 'can you review the upload fix <https://github.com/acme/web/pull/2106|#2106>?'),
    msg(2, RAJ, 'Raj', "can't take this one, ask someone else please"),
  ];
  await InboxItems.insertOne(item([slack(messages)], {
    state: 'done', closedBy: 'merge', closedAt: new Date(), why: 'PRs merged', title: 'Upload fix #2106',
    aiSummary: 'Ken asked for your review of #2106; you declined; nothing new is needed from you unless he follows up',
    nextOwner: 'none', aiAt: new Date(Number(ts(3)) * 1000),
  }));
  await SlackThreads.insertOne(thread(messages));
  const signal = () => InboxItems.updateOne({ _id: ID }, { $push: { pendingSignals: { kind: 'recheck', text: 'closed by an old rule', at: new Date(0) } } } as never);
  // a reason like "unrouted" with no owed ask
  await signal();
  decide({ action: 'needs_you', openAsk: true, reason: 'Nobody has been routed the review', nextOwner: 'raj', owedAsk: null } as never);
  await itemTriagePass(RAJ, '0');
  // an "ask" quoted from before the summary that already says nothing is needed
  await signal();
  decide({ action: 'needs_you', openAsk: true, reason: 'Ken asked for your review', nextOwner: 'raj', owedAsk: 'can you review the upload fix' } as never);
  await itemTriagePass(RAJ, '0');
  // an "ask" that is not in the thread at all
  await signal();
  decide({ action: 'needs_you', openAsk: true, reason: 'Ken needs an answer', nextOwner: 'raj', owedAsk: 'please merge it today' } as never);
  await itemTriagePass(RAJ, '0');
  const doc = (await InboxItems.findOne({ _id: ID }))!;
  expect(doc.state).toBe('done');
  expect(doc.decisions?.map(d => d.refused)).toEqual([
    'Not a reason to reopen: Nobody has been routed the review', 'Its summary says nothing is needed and nothing newer asks', 'The quoted ask is not in the thread',
  ]);
  // a new ask from Ken after the summary does reopen it
  await req('POST', '/desk/gabbar', { channel: CH, channelType: 'channel', ts: ts(9), threadTs: root, senderId: KEN, senderName: 'Ken', text: 'nobody picked it up, can you review after all?' });
  decide({ action: 'needs_you', openAsk: true, reason: 'Ken asks again', nextOwner: 'raj', owedAsk: 'can you review after all?' } as never);
  await itemTriagePass(RAJ, '0');
  expect((await InboxItems.findOne({ _id: ID }))!.state).toBe('needs_you');
});
