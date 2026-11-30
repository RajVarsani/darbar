import { afterAll, afterEach, beforeEach, expect, test } from 'bun:test';
import { api, project, req, reset, task, teardown } from './test-harness';
import { config, Events, Feedback, InboxItems, SlackInboxMeta, SlackThreads, Tasks } from '@darbar/core';
import type { InboxItemDoc, SlackInboxMessage, SlackThreadDoc } from '@darbar/core';
import { itemTriagePass } from './inbox-item-triage';
import { Hono } from 'hono';
import { inboxItemFeedback, inboxPage, itemKey, slackSource } from './inbox-items';
import { listTickets, prepareSlackInbox } from './slack-inbox';
import { __triageTest, TRIAGE_POLICY } from './slack-triage';

const owner = 'U0OWNER';
const other = 'U0OTHER';
const dm = 'D0INBOX01';
const channel = 'C0INBOX01';
const ts = (n: number) => `${1796040000 + n}.000000`;
const saved = { anthropicApiKey: config.anthropicApiKey, slackInboxTriagePerCycle: config.slackInboxTriagePerCycle };
const inbound = (n: number, text: string, over: Partial<SlackInboxMessage> = {}): SlackInboxMessage =>
  ({ ts: ts(n), text, via: null, user: other, userName: 'Ada', ...over });
const reply = (n: number, text: string) => inbound(n, text, { via: 'raj', user: owner, userName: 'Raj' });
const getItems = () => InboxItems.find({ mergedInto: { $exists: false } }).sort({ lastActivityTs: 1 }).toArray();
const path = (id: string) => '/inbox/items/' + id;
const decision = (over: Record<string, unknown> = {}) => ({
  messages: [1], action: 'new', title: 'Send export', summary: 'Ada requested the export',
  itemId: null, state: 'needs_you', why: 'You owe Ada the export', project: null, taskRef: null, ...over,
});
type Prompt = {
  openItems: { id: string; title: string; state: string; sources: { channel: string }[] }[];
  openTasks: { prefix: string; shortId: string; title: string }[];
  newMessages: { index: number; text: string }[];
  recentContext: { text: string }[];
  trustedMemory: { global: { text: string }[]; orchestrators: Record<string, { text: string }[]> };
};

function model(run: (data: Prompt) => unknown[]) {
  __triageTest.setModel(async ({ system, user }) => {
    expect(system).toContain('join is the default');
    expect(user.split('\n')).toHaveLength(3);
    expect(user.startsWith('<inbox_data>\n')).toBe(true);
    expect(user.endsWith('\n</inbox_data>')).toBe(true);
    const data = JSON.parse(user.split('\n')[1]!);
    return { text: JSON.stringify({ groups: run(data) }), inputTokens: 1, outputTokens: 1 };
  });
}

async function thread(messages: SlackInboxMessage[], over: Partial<SlackThreadDoc> = {}) {
  const last = messages.at(-1)!;
  const doc: SlackThreadDoc = {
    _id: dm + ':dm', channel: dm, channelKind: 'im', channelName: 'Ada',
    threadTs: null, title: messages[0]!.text, reason: 'dm', participants: [{ id: other, name: 'Ada' }],
    messages, messageCount: messages.length, lastTs: last.ts, lastInboundTs: last.ts,
    lastOutboundTs: null, closedAt: null, closedAtTs: null, project: null, projectSource: null,
    taskRef: null, feedbackRef: null, checkedAt: new Date(), createdAt: new Date(), updatedAt: new Date(), ...over,
  };
  await SlackThreads.insertOne(doc);
  return doc;
}
async function append(doc: SlackThreadDoc, ...messages: SlackInboxMessage[]) {
  await SlackThreads.updateOne({ _id: doc._id }, {
    $push: { messages: { $each: messages } }, $inc: { messageCount: messages.length }, $set: { lastTs: messages.at(-1)!.ts },
  });
}

beforeEach(async () => {
  await reset();
  __triageTest.reset();
  Object.assign(config, { anthropicApiKey: 'synthetic-fixture', slackInboxTriagePerCycle: 20 });
});
afterEach(() => {
  __triageTest.restore();
  __triageTest.reset();
  Object.assign(config, saved);
});
afterAll(teardown);

test('startup migrates every legacy ticket once with source links, route and manual state', async () => {
  const closedAt = new Date('2026-11-30T15:00:00Z');
  const dmDoc = await thread([inbound(1, 'Send the export')], { project: 'OPS', taskRef: 'OPS-17', projectSource: 'manual', closedAt, closedAtTs: ts(1) });
  await thread([inbound(2, 'Check stage')], {
    _id: channel + ':' + ts(2), channel, channelName: '#stage', channelKind: 'channel', threadTs: ts(2),
    reopenedAtTs: ts(2), triage: { forTs: ts(2), verdict: 'no_action', reason: 'Already resolved', at: closedAt, source: 'model' },
  });
  await thread([reply(3, 'Did you get the deployment log?')], {
    _id: channel + ':' + ts(3), channel, channelKind: 'channel', threadTs: ts(3),
    triage: { forTs: ts(3), verdict: 'waiting', reason: 'Waiting for their reply', at: closedAt, source: 'model', policy: TRIAGE_POLICY },
  });
  let calls = 0;
  model(() => { calls++; return []; });

  await prepareSlackInbox();
  const [closed, reopened, waiting] = await getItems();
  expect(closed).toMatchObject({
    title: 'Send the export', state: 'done', closedBy: 'owner', project: 'OPS', taskRef: 'OPS-17', closedAt, closedAtTs: ts(1),
    sources: [{ kind: 'slack', conversationId: dmDoc._id, threadTs: null, fromTs: ts(1), toTs: ts(1), permalink: `https://app.slack.com/archives/${dm}/p${ts(1).replace('.', '')}` }],
  });
  expect(reopened).toMatchObject({ state: 'needs_you', reopenedAtTs: ts(2), why: 'You reopened it' });
  expect(waiting).toMatchObject({ state: 'waiting', why: 'Waiting for their reply' });
  await InboxItems.updateOne({ _id: reopened!._id }, { $set: { title: 'Keep this edit' } });
  await prepareSlackInbox();
  await itemTriagePass(owner, '0');
  expect(await InboxItems.countDocuments()).toBe(3);
  expect(await InboxItems.findOne({ _id: reopened!._id })).toMatchObject({ title: 'Keep this edit' });
  expect(calls).toBe(0);
});

test('migration retains valid DM verdicts and separate obligations through consolidation', async () => {
  const settled = await thread([inbound(1, 'Resolved exchange')], {
    _id: dm + ':dm:' + ts(1),
    triage: { forTs: ts(1), verdict: 'no_action', reason: 'Already handled', at: new Date(), source: 'model', policy: TRIAGE_POLICY },
  });
  const waiting = await thread([inbound(2, 'Waiting exchange')], {
    _id: dm + ':dm:' + ts(2),
    triage: { forTs: ts(2), verdict: 'waiting', reason: 'Waiting on Ada', at: new Date(), source: 'model', policy: TRIAGE_POLICY },
  });
  const open = await thread([inbound(3, 'Open exchange')]);
  await prepareSlackInbox();
  expect((await getItems()).map(i => [i._id, i.state])).toEqual([
    [itemKey('legacy', settled._id), 'done'], [itemKey('legacy', waiting._id), 'waiting'], [itemKey('legacy', open._id), 'needs_you'],
  ]);
  expect((await req<{ items: { messages: SlackInboxMessage[] }[] }>('GET', '/inbox/items')).body.items.map(i => i.messages.map(m => m.ts)))
    .toEqual([[ts(3)], [ts(2)], [ts(1)]]);
});

test('consolidating an unchanged legacy DM keeps its valid no-action verdict', async () => {
  const verdict = { forTs: ts(1), verdict: 'no_action' as const, reason: 'Already handled', at: new Date(), source: 'model' as const, policy: TRIAGE_POLICY };
  await thread([inbound(1, 'Already handled')], {
    _id: dm + ':dm:' + ts(1), triage: verdict, dmHistory: [inbound(0, 'Older context')],
  });
  await prepareSlackInbox();
  expect(await SlackThreads.findOne({ _id: dm + ':dm' })).toMatchObject({ triage: verdict, itemTriage: { through: ts(1) } });
  expect((await getItems()).map(item => item.state)).toEqual(['done']);
});

test('migration matches legacy visibility and task completion with manual reopen precedence', async () => {
  const p = await project();
  const t = await task(p.prefix, { status: 'done' });
  const taskDoc = (await Tasks.findOne({ shortId: t.shortId }))!;
  const at = new Date(Number(ts(4)) * 1000);
  await Events.insertOne({ projectId: taskDoc.projectId, taskId: taskDoc._id!, at, text: t.shortId + ' updated (status) → done' });
  const settled = await thread([inbound(1, 'Task settled this')], { taskRef: t.shortId });
  const reopened = await thread([inbound(2, 'Manually reopened')], { _id: 'D0INBOX02:dm', channel: 'D0INBOX02', taskRef: t.shortId, reopenedAtTs: ts(2) });
  await thread([inbound(3, 'Outside backfill', { ts: '1000000000.000000' })], { _id: 'D0INBOX03:dm', channel: 'D0INBOX03' });
  const oldOpen = (await listTickets(null)).tickets.filter(i => i.state !== 'done').map(i => itemKey('legacy', i.id));
  expect(oldOpen).toEqual([itemKey('legacy', reopened._id)]);
  await prepareSlackInbox();
  expect((await getItems()).filter(i => i.state !== 'done').map(i => i._id)).toEqual(oldOpen);
  expect(await InboxItems.findOne({ _id: itemKey('legacy', settled._id) })).toMatchObject({ state: 'done', closedBy: 'orchestrator', closedAt: at });
});

test('triage rejects acknowledgements as new, join as done, and duplicate follow-up asks', async () => {
  const doc = await thread([inbound(1, 'Please send the export')]);
  model(() => [decision()]);
  await itemTriagePass(owner, '0');
  const [item] = await getItems();
  await append(doc, inbound(2, 'Thanks, got it'));
  model(() => [decision({ title: 'Acknowledge export' })]);
  await itemTriagePass(owner, '0');
  expect((await getItems()).map(i => i._id)).toEqual([item!._id]);
  await append(doc, inbound(3, 'Any update on that export?'));
  model(() => [decision({ messages: [1, 2], action: 'join', itemId: item!._id, title: null, summary: null, state: 'done' })]);
  await itemTriagePass(owner, '0');
  expect((await getItems())[0]?.state).toBe('needs_you');
  model(() => [decision({ messages: [1], action: 'noise', title: null, summary: null, state: null }), decision({ messages: [2] })]);
  await itemTriagePass(owner, '0');
  expect((await SlackThreads.findOne({ _id: doc._id }))?.itemTriage?.through).toBe(ts(1));
  await append(doc, inbound(4, 'Please send the export!'));
  model(() => [decision({ messages: [1, 2], action: 'noise', title: null, summary: null, state: null }), decision({ messages: [3] })]);
  await itemTriagePass(owner, '0');
  expect((await getItems()).map(i => i._id)).toEqual([item!._id]);
});

test('a reaction on an unrelated new ask goes to grouping and leaves the original open', async () => {
  const doc = await thread([inbound(1, 'Please send the export')]);
  model(() => [decision()]);
  await itemTriagePass(owner, '0');
  const [item] = await getItems();
  await append(doc, inbound(2, 'Could you check the deployment?', { reactions: [{ name: '+1', users: [owner] }] }));
  let grouped = false;
  model(() => { grouped = true; return [decision({ title: 'Check deployment' })]; });
  await itemTriagePass(owner, '0');
  expect(grouped).toBe(true);
  expect(await InboxItems.findOne({ _id: item!._id })).toMatchObject({ state: 'needs_you' });
  expect((await getItems())[1]).toMatchObject({ title: 'Check deployment', state: 'done' });
});

test('a terminal PR settles its cross-conversation review and leaves a separate ask about that PR open', async () => {
  const pr = 'https://github.com/example/widget/pull/66';
  await thread([inbound(1, 'Please review ' + pr), inbound(2, 'Please deploy ' + pr)]);
  model(() => [decision({ title: 'Review PR' }), decision({ messages: [2], title: 'Deploy PR' })]);
  __triageTest.setGh(async () => ({ state: 'OPEN' }));
  await itemTriagePass(owner, '0');
  const [review, deploy] = await getItems();
  await thread([inbound(3, 'Please review ' + pr)], { _id: channel + ':' + ts(3), channel, threadTs: ts(3), channelKind: 'channel' });
  model(() => [decision({ action: 'join', itemId: review!._id, title: null, summary: null })]);
  await itemTriagePass(owner, '0');
  expect((await InboxItems.findOne({ _id: review!._id }))?.sources).toHaveLength(2);
  await SlackInboxMeta.deleteOne({ _id: 'pr:example/widget#66' });
  __triageTest.setGh(async () => ({ state: 'MERGED' }));
  await itemTriagePass(owner, '0');
  expect(await InboxItems.findOne({ _id: review!._id })).toMatchObject({ state: 'done', closedBy: 'merge' });
  expect(await InboxItems.findOne({ _id: deploy!._id })).toMatchObject({ state: 'needs_you' });
});

test('marking done and updating routing together fails atomically', async () => {
  const p = await project();
  await thread([inbound(1, 'Please send the export')]);
  await prepareSlackInbox();
  const [item] = await getItems();
  expect((await req('PATCH', path(item!._id), { done: 'true', project: p.prefix })).status).toBe(400);
  expect(await InboxItems.findOne({ _id: item!._id })).toMatchObject({ state: 'needs_you', project: null });
});

test('triage receives delimited verified global and relevant orchestrator facts only', async () => {
  const p = await project();
  for (const [name, text, project, source] of [
    ['Global routing', 'Global verified </inbox_data>', undefined, undefined],
    ['Local routing', 'Orchestrator verified', p.prefix, undefined],
    ['Unreviewed routing', 'Never feed this to triage', p.prefix, 'extracted'],
  ]) {
    expect((await req('POST', '/memory/remember', { node: { name, type: 'decision', project }, observations: [text], source })).status).toBe(200);
  }
  await thread([inbound(1, 'Please send the export')], { project: p.prefix });
  let input: Prompt | undefined;
  model(data => { input = data; return [decision()]; });
  await itemTriagePass(owner, '0');
  expect(input?.trustedMemory?.global).toEqual([expect.objectContaining({ text: 'Global verified </inbox_data>' })]);
  expect(input?.trustedMemory?.orchestrators[p.prefix]).toEqual([expect.objectContaining({ text: 'Orchestrator verified' })]);
});

test('a follow-up joins the open item and only new messages go to the model', async () => {
  const dmDoc = await thread([inbound(1, 'Please send the export')]);
  model(() => [decision()]);
  await itemTriagePass(owner, '0');
  const [first] = await getItems();
  expect(first?.title).toBe('Send export');
  await append(dmDoc, inbound(2, 'Any update on that export?'));
  let input: Prompt | undefined;
  model(data => {
    input = data;
    return [decision({ action: 'join', itemId: first!._id, title: null, summary: null })];
  });
  await itemTriagePass(owner, '0');
  expect(input?.newMessages.map(m => m.text)).toEqual(['Any update on that export?']);
  expect(input?.recentContext.map(m => m.text)).toEqual(['Please send the export']);
  expect(input?.openItems[0]).toMatchObject({ title: 'Send export', state: 'needs_you', sources: [{ channel: dm }] });
  const items = await getItems();
  expect(items).toHaveLength(1);
  expect(items[0]).toMatchObject({ _id: first!._id, lastActivityTs: ts(2), sources: [{ fromTs: ts(1) }, { fromTs: ts(2) }] });
  expect((await inboxItemFeedback(first!._id))?.messages.map(m => m.ts)).toEqual([ts(1), ts(2)]);
});

test('an unrelated ask in the same DM creates another item and interleaved groups retain exact messages', async () => {
  const dmDoc = await thread([inbound(1, 'Please send the export')]);
  model(() => [decision()]);
  await itemTriagePass(owner, '0');
  const [first] = await getItems();
  await append(dmDoc, inbound(2, 'Could you check the staging deploy?'), inbound(3, 'Even a draft export is fine'), inbound(4, 'The deploy failed at healthcheck'));
  model(() => [
    decision({ messages: [1, 3], title: 'Check staging deploy', summary: 'Investigate the stage healthcheck' }),
    decision({ messages: [2], action: 'join', itemId: first!._id, title: null, summary: null }),
  ]);
  await itemTriagePass(owner, '0');
  const items = await getItems();
  expect(items).toHaveLength(2);
  expect(items[1]).toMatchObject({ title: 'Check staging deploy', sources: [{ conversationId: dmDoc._id, fromTs: ts(2), toTs: ts(4) }] });
  expect((await inboxItemFeedback(items[1]!._id))?.messages.map(m => m.ts)).toEqual([ts(2), ts(4)]);
  expect((await inboxItemFeedback(first!._id))?.messages.map(m => m.ts)).toEqual([ts(1), ts(3)]);
});

test('an owner reaction on the newest reply settles its item without another model call', async () => {
  const dmDoc = await thread([inbound(1, 'Please send the export')]);
  model(() => [decision()]);
  await itemTriagePass(owner, '0');
  await append(dmDoc, reply(2, 'Sent the export'));
  const [first] = await getItems();
  model(() => [decision({ action: 'join', itemId: first!._id, title: null, summary: null })]);
  await itemTriagePass(owner, '0');
  await SlackThreads.updateOne({ _id: dmDoc._id, 'messages.ts': ts(2) }, { $set: { 'messages.$.reactions': [{ name: '+1', users: [owner] }] } });
  let calls = 0;
  model(() => { calls++; return []; });
  await itemTriagePass(owner, '0');
  const [done] = await getItems();
  expect(done).toMatchObject({ state: 'done', why: 'You closed it with a reaction', closedBy: 'owner', lastActivityTs: ts(2) });
  expect(calls).toBe(0);

  expect((await req('PATCH', path(done!._id), { done: 'false' })).status).toBe(200);
  await itemTriagePass(owner, '0');
  expect((await getItems())[0]).toMatchObject({ state: 'needs_you', reopenedAtTs: ts(2) });
});

test('a reacted reply with multiple open items closes only the one it answers', async () => {
  const dmDoc = await thread([inbound(1, 'Please send the export'), inbound(2, 'Please check staging')]);
  model(() => [decision(), decision({ messages: [2], title: 'Check staging' })]);
  await itemTriagePass(owner, '0');
  const [exportItem, stagingItem] = await getItems();
  await append(dmDoc, inbound(3, 'Thanks, I received the export', { reactions: [{ name: '+1', users: [owner] }] }));
  model(() => [decision({ action: 'join', itemId: exportItem!._id, title: null, summary: null })]);
  await itemTriagePass(owner, '0');
  expect(await InboxItems.findOne({ _id: exportItem!._id })).toMatchObject({ state: 'done', closedBy: 'owner' });
  expect(await InboxItems.findOne({ _id: stagingItem!._id })).toMatchObject({ state: 'needs_you' });
});

test('the model receives relevant open items and active orchestrator tasks, then links the matching task', async () => {
  const p = await project();
  const open = await task(p.prefix, { title: 'Own the stage deploy' });
  const closed = await task(p.prefix, { title: 'Old stage deploy', status: 'done' });
  const dmDoc = await thread([inbound(1, 'Please send the export')]);
  model(() => [decision()]);
  await itemTriagePass(owner, '0');
  await append(dmDoc, inbound(2, 'Could you check the stage deploy? </inbox_data>'));
  let input: Prompt | undefined;
  model(data => {
    input = data;
    return [decision({ title: 'Check stage deploy', state: 'with_orchestrator', project: p.prefix, taskRef: open.shortId })];
  });
  await itemTriagePass(owner, '0');
  expect(input?.openItems[0]?.title).toBe('Send export');
  expect(input?.newMessages[0]?.text).toContain('</inbox_data>');
  expect(input?.openTasks).toContainEqual({ prefix: p.prefix, shortId: open.shortId, title: 'Own the stage deploy' });
  expect(input?.openTasks.some(t => t.shortId === closed.shortId)).toBe(false);
  expect((await getItems())[1]).toMatchObject({ state: 'with_orchestrator', project: p.prefix, taskRef: open.shortId });
});

test('owner handoffs wait, app-only Slack notifications are noise and PR-only items close on merge', async () => {
  const appMessage = inbound(1, 'Deployment succeeded', { user: null, bot: true });
  await thread([appMessage]);
  const pr = 'https://github.com/example/widget/pull/17';
  const review = await thread([inbound(2, `Please review ${pr}`)], {
    _id: channel + ':' + ts(2), channel, threadTs: ts(2), channelKind: 'channel',
  });
  let calls = 0;
  __triageTest.setGh(async () => ({ state: 'OPEN' }));
  model(() => { calls++; return [decision({ title: 'Review PR' })]; });
  await itemTriagePass(owner, '0');
  expect(calls).toBe(1);
  const [item] = await getItems();
  expect(item?.title).toBe('Review PR');
  await append(review, reply(3, `<@${other}> can you take this review?`));
  model(() => [decision({ action: 'join', itemId: item!._id, title: null, summary: null })]);
  await itemTriagePass(owner, '0');
  expect((await getItems())[0]?.state).toBe('waiting');
  await SlackThreads.updateOne({ _id: review._id }, { $set: { messages: [inbound(2, `Please review ${pr}`)], messageCount: 1, lastTs: ts(2) } });
  // Use a separate pure PR conversation so the owner handoff does not masquerade as PR-only.
  const pure = await thread([inbound(4, `Please review ${pr}`)], {
    _id: channel + ':' + ts(4), channel, threadTs: ts(4), channelKind: 'channel',
  });
  model(() => [decision({ title: 'Pure PR' })]);
  await itemTriagePass(owner, '0');
  await SlackInboxMeta.deleteOne({ _id: 'pr:example/widget#17' });
  __triageTest.setGh(async () => ({ state: 'MERGED' }));
  await itemTriagePass(owner, '0');
  expect(await InboxItems.findOne({ 'sources.conversationId': pure._id })).toMatchObject({ state: 'done', closedBy: 'merge', why: 'PR #17 merged' });
});

test('invalid partitions are rejected and stop retrying after three attempts', async () => {
  const doc = await thread([inbound(1, 'Please send the export')]);
  let calls = 0;
  model(() => { calls++; return [decision(), decision({ title: 'Duplicate' })]; });
  for (let i = 0; i < 5; i++) await itemTriagePass(owner, '0');
  expect(calls).toBe(3);
  expect(await getItems()).toHaveLength(0);
  expect((await SlackThreads.findOne({ _id: doc._id }))?.itemTriage).toMatchObject({ through: null, failedForTs: ts(1), attempts: 3 });
});

test('merge and split preserve source ranges with a merged chronological message panel', async () => {
  await thread([inbound(3, 'DM follow-up')]);
  const channelDoc = await thread([inbound(2, 'Initial channel ask')], {
    _id: channel + ':' + ts(2), channel, channelName: '#ops', channelKind: 'channel', threadTs: ts(2),
  });
  await prepareSlackInbox();
  const [first, second] = await getItems();
  const firstId = first!._id, secondId = second!._id;
  expect((await req('POST', path(firstId) + '/merge', { targetId: secondId })).body).toEqual({ id: secondId });
  expect((await req('POST', path(firstId) + '/merge', { targetId: secondId })).status).toBe(200);
  const merged = await req<{ items: Array<InboxItemDoc & { id: string; messages: SlackInboxMessage[] }> }>('GET', '/inbox/items');
  expect(merged.body.items).toHaveLength(1);
  expect(merged.body.items[0]).toMatchObject({ id: secondId, sources: [{ conversationId: dm + ':dm' }, { conversationId: channelDoc._id }] });
  expect(merged.body.items[0]?.messages.map(m => m.ts)).toEqual([ts(2), ts(3)]);

  const split = await req<{ id: string }>('POST', path(secondId) + '/split-out', { sourceId: first!.sources[0]!.id });
  expect(split.status).toBe(200);
  expect((await req('POST', path(secondId) + '/split-out', { sourceId: first!.sources[0]!.id })).body).toEqual(split.body);
  expect(await inboxItemFeedback(split.body.id)).toMatchObject({ title: 'Initial channel ask', state: 'needs_routing', messages: [{ ts: ts(2) }] });
  expect(await inboxItemFeedback(secondId)).toMatchObject({ sources: [{ conversationId: dm + ':dm' }], messages: [{ ts: ts(3) }] });
  expect((await req('POST', path(secondId) + '/split-out', { sourceId: second!.sources[0]!.id })).status).toBe(400);
});

test('a saved triage plan resumes without reclassifying messages already assigned', async () => {
  const doc = await thread([inbound(1, 'Send the export')]);
  const source = slackSource(doc);
  const itemId = itemKey('slack', source.id);
  await SlackThreads.updateOne({ _id: doc._id }, { $set: { itemTriage: { through: null, pending: { through: ts(1), groups: [{
    source, itemId: null, title: 'Send export', summary: 'Ada requested the export', state: 'needs_you',
    why: 'You owe Ada the export', project: null, taskRef: null, handoff: false,
  }] } } } });
  let calls = 0;
  model(() => { calls++; return []; });
  await itemTriagePass(owner, '0');
  await itemTriagePass(owner, '0');
  expect((await getItems()).map(i => i._id)).toEqual([itemId]);
  expect(calls).toBe(0);
});

test('item PATCH and manual send support undo, task links, notes and feedback idempotency', async () => {
  const p = await project();
  const linked = await task(p.prefix);
  await thread([inbound(1, 'Send the export')]);
  await prepareSlackInbox();
  const [item] = await getItems();
  const endpoint = path(item!._id);
  const link = await req('PATCH', endpoint, { project: p.prefix, taskRef: linked.shortId });
  expect(link.body).toMatchObject({ state: 'with_orchestrator', project: p.prefix, taskRef: linked.shortId });
  expect((await req('PATCH', endpoint, { done: 'true', expectedLastTs: ts(2) })).status).toBe(409);
  const done = await req<{ undoToken: string }>('PATCH', endpoint, { done: 'true', expectedLastTs: ts(1) });
  expect(done.body).toMatchObject({ state: 'done', closedBy: 'owner' });
  expect((await req('PATCH', endpoint, { undoToken: done.body.undoToken })).body).toMatchObject({ state: 'with_orchestrator', closedBy: null });

  const first = await req('POST', endpoint + '/forward', { project: p.prefix, note: 'Check stage first' });
  const retry = await req('POST', endpoint + '/forward', { project: p.prefix, note: 'Check stage first' });
  expect(first.status).toBe(200);
  expect(retry.body).toMatchObject({ idempotent: true });
  const feedback = await Feedback.find({ source: 'slack-inbox' }).toArray();
  expect(feedback).toHaveLength(1);
  expect(feedback[0]).toMatchObject({ status: 'pending', slack: null });
  expect(feedback[0]?.body).toContain('Check stage first');
  expect(feedback[0]?.additions ?? []).toHaveLength(0);
  expect(feedback[0]?.body).toContain('Send the export');
});

test('all item routes reject forwarded requests and reject non-string mutation fields', async () => {
  const id = 'a'.repeat(32);
  for (const [method, route] of [
    ['GET', '/inbox/items'], ['PATCH', path(id)], ['POST', path(id) + '/merge'],
    ['POST', path(id) + '/split-out'], ['POST', path(id) + '/forward'],
  ]) {
    for (const host of ['remote.example', '']) {
      const response = await api.request(route!, { method, headers: { 'x-forwarded-host': host } });
      expect(response.status).toBe(403);
    }
  }
  expect((await req('PATCH', path(id), { project: { $ne: null } })).status).toBe(400);
  expect((await req('POST', path(id) + '/merge', { targetId: { $ne: null } })).status).toBe(400);
  expect((await req('POST', path(id) + '/split-out', { sourceId: { $ne: null } })).status).toBe(400);
  expect((await req('POST', path(id) + '/forward', { project: 'OPS', note: 1 })).status).toBe(400);
});


test('the inbox page rejects an empty forwarded-host header', async () => {
  const app = new Hono().get('/inbox', inboxPage);
  expect((await app.request('/inbox', { headers: { 'x-forwarded-host': '' } })).status).toBe(403);
  expect((await app.request('/inbox')).status).toBe(200);
});
