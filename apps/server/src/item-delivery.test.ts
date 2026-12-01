// DAR-540: the decision judges every matter against its "done when" with delivery context (PR base and whether it reached main,
// linked task, Linear, who raised it), on its own configured model. Stubbed model and gh, scratch db, no Slack/GitHub/Linear writes.
import { afterAll, afterEach, beforeEach, expect, test } from 'bun:test';
import { config, InboxItems, SlackThreads } from '@darbar/core';
import type { InboxGithubSource, InboxItemDoc, InboxSlackSource, SlackInboxMessage, SlackThreadDoc } from '@darbar/core';
import { req, reset, teardown, deskReq } from './test-harness';
import { itemTriagePass } from './inbox-item-triage';
import { itemKey } from './inbox-items';
import { __triageTest } from './slack-triage';
import { __prPollTest, pollPrStates } from './pr-poll';

const RAJ = 'U0RAJ';
const ts = (n: number) => `${1796040000 + n}.000000`;
const ID = 'a'.repeat(32);
const saved = { anthropicApiKey: config.anthropicApiKey, gabbarOwnerId: config.gabbarOwnerId, slackInboxTriagePerCycle: config.slackInboxTriagePerCycle, prPollMs: config.prPollMs,
  itemDecisionModel: (config as Record<string, unknown>).itemDecisionModel, itemSummaryModel: (config as Record<string, unknown>).itemSummaryModel };
const msg = (n: number, user: string, name: string, text: string): SlackInboxMessage => ({ ts: ts(n), user, userName: name, text, via: user === RAJ ? 'raj' : null });
function seed(channel: string, label: string, messages: SlackInboxMessage[], pr: Partial<InboxGithubSource>, over: Partial<InboxItemDoc> = {}) {
  const conv = `${channel}:${ts(1)}`;
  const slack: InboxSlackSource = { kind: 'slack', id: itemKey('s', conv), conversationId: conv, channel, threadTs: ts(1), fromTs: ts(1), toTs: messages.at(-1)!.ts,
    messageTs: messages.map(m => m.ts), sourceMessages: messages, permalink: 'x', label, participantIds: [] };
  const github: InboxGithubSource = { kind: 'github', id: itemKey('pr'), repo: 'acme/api', prNumber: 1207, permalink: 'https://github.com/acme/api/pull/1207', label: 'api#1207', ...pr };
  const thread: SlackThreadDoc = { _id: conv, channel, channelKind: 'channel', channelName: label, threadTs: ts(1), title: 't', participants: [], messages, messageCount: messages.length,
    lastTs: messages.at(-1)!.ts, lastInboundTs: null, lastOutboundTs: null, reason: 'participant', closedAt: null, closedAtTs: null, project: null, projectSource: null, taskRef: null,
    feedbackRef: null, itemTriage: { through: messages.at(-1)!.ts }, checkedAt: new Date(), createdAt: new Date(), updatedAt: new Date() };
  return Promise.all([
    SlackThreads.insertOne(thread),
    InboxItems.insertOne({ _id: ID, title: 't', summary: 's', state: 'needs_you', why: 'w', project: null, taskRef: null, sources: [slack, github],
      lastActivityTs: messages.at(-1)!.ts, closedAt: null, closedBy: null, ...over }),
  ]);
}

type View = { id: string; doneWhen: string | null; doneWhenBy: string | null; originalAsk: { speaker: string; text: string } | null; recent: { text: string }[];
  pullRequests: { pr: string; state: string | null; base: string | null; inMain: boolean | null }[]; channels: string[] };
let views: View[] = [];
let models: Record<string, (string | undefined)[]> = {};
/** A stand-in for a careful model: it reads doneWhen and the delivery context, never a fixed rule. */
function smartModel(write: (v: View) => { doneWhen: string; raisedBy: string }) {
  __triageTest.setModel(async ({ system, user, ...rest }) => {
    const model = (rest as { model?: string }).model;
    const data = JSON.parse(user.split('\n')[1]!);
    if (system.startsWith('You are the one triage')) {
      (models.decide ??= []).push(model);
      views.push(...data.items);
      return { text: JSON.stringify({ items: data.items.map((v: View) => {
        const criterion = v.doneWhen ?? write(v).doneWhen;
        const needsProd = /production/i.test(criterion);
        const delivered = v.pullRequests.every(p => p.state === 'merged' && (!needsProd || p.inMain === true || p.base === 'main'));
        return { id: v.id, doneWhen: v.doneWhen ? null : criterion, raisedBy: write(v).raisedBy,
          doneWhenCheck: delivered ? `Met: ${criterion}` : `Unmet: ${criterion}; merged to ${v.pullRequests.map(p => p.base).join(', ')}, not in production yet`,
          action: delivered ? 'done' : 'keep', openAsk: false, owedAsk: null, reason: delivered ? 'Delivered' : 'Merged to stage only; not in production', nextOwner: delivered ? 'none' : 'raj' };
      }) }), inputTokens: 1, outputTokens: 1 };
    }
    if (system.startsWith('You write the label')) (models.summary ??= []).push(model);
    else if (system.includes('join is the default')) (models.grouping ??= []).push(model);
    return { text: system.includes('join is the default') ? '{"groups":[]}' : '{"items":[]}', inputTokens: 1, outputTokens: 1 };
  });
}

beforeEach(async () => {
  await reset();
  views = []; models = {};
  Object.assign(config, { anthropicApiKey: 'synthetic-fixture', gabbarOwnerId: RAJ, slackInboxTriagePerCycle: 20, prPollMs: 60_000, itemDecisionModel: 'decide-model-x', itemSummaryModel: 'summary-model-y' });
});
afterEach(() => { __triageTest.restore(); __prPollTest.setRunner(null); Object.assign(config, saved); });
afterAll(teardown);

test('a customer request whose PR merged to stage stays open, judged against its done-when with the PR base in view', async () => {
  await seed('C0APPFB001', '#app-feedback', [
    msg(1, 'U0HEDY', 'Hedy', 'customer asked: can cases take JPEG and PNG uploads? <@U0RAJ> can you raise a PR'),
    msg(2, RAJ, 'Raj', 'PR is up https://github.com/acme/api/pull/1207'),
  ], { prState: 'open' });
  // the PR merges into stage; the poll learns its base and that main does not contain it yet
  __prPollTest.setRunner(async prs => ({ data: Object.fromEntries(prs.map((_, i) => [`p${i}`, { pullRequest: { state: 'MERGED', merged: true, title: 'Case JPEG uploads', baseRefName: 'stage', mergeCommit: { oid: 'abc1234def5678' } } }])) }));
  __prPollTest.setCompareRunner?.(async list => list.map(() => 'AHEAD'));
  await pollPrStates();
  const pr = (await InboxItems.findOne({ _id: ID }))!.sources.find(s => s.kind === 'github') as InboxGithubSource & { base?: string; inMain?: boolean };
  expect([pr.prState, pr.base, pr.inMain]).toEqual(['merged', 'stage', false]);
  smartModel(() => ({ doneWhen: 'Customer can upload JPEG and PNG to Cases in production', raisedBy: 'customer via Hedy (CS)' }));
  await itemTriagePass(RAJ, '0');
  const doc = (await InboxItems.findOne({ _id: ID }))! as InboxItemDoc & { doneWhen?: string; raisedBy?: string };
  expect(doc.state).toBe('needs_you');
  expect(doc).toMatchObject({ doneWhen: 'Customer can upload JPEG and PNG to Cases in production', doneWhenBy: 'ai', raisedBy: 'customer via Hedy (CS)' });
  expect(views[0]!.pullRequests[0]).toMatchObject({ state: 'merged', base: 'stage', inMain: false });
  expect(views[0]!.originalAsk?.text).toContain('customer asked');
  expect((doc.decisions!.at(-1) as unknown as { doneWhenCheck: string }).doneWhenCheck).toContain('Unmet');
  expect(models.decide).toEqual(['decide-model-x']);
});

test('a pure teammate review request closes when its PR merges', async () => {
  await seed('C0PRREVIEWS', '#pr-reviews', [msg(1, 'U0ADA', 'Ada', 'can you review https://github.com/acme/api/pull/1207 please')],
    { prState: 'merged', title: 'Fix', base: 'stage', inMain: false } as Partial<InboxGithubSource>, { pendingSignals: [{ kind: 'prs_finished', text: 'All linked PRs merged', at: new Date(0) }] } as Partial<InboxItemDoc>);
  smartModel(() => ({ doneWhen: "Ada's PR api#1207 is reviewed or merged", raisedBy: 'teammate Ada' }));
  await itemTriagePass(RAJ, '0');
  const doc = (await InboxItems.findOne({ _id: ID }))! as InboxItemDoc & { doneWhen?: string };
  expect(doc).toMatchObject({ state: 'done', doneWhen: "Ada's PR api#1207 is reviewed or merged" });
});

test("Raj's edited done-when is stored as his, used verbatim by the decision, and never overwritten by the model", async () => {
  await seed('C0APPFB001', '#app-feedback', [msg(1, 'U0HEDY', 'Hedy', 'customer wants JPEG uploads')], { prState: 'merged', base: 'main' } as Partial<InboxGithubSource>,
    { doneWhen: 'AI wrote this', doneWhenBy: 'ai' } as Partial<InboxItemDoc>);
  expect((await deskReq('PATCH', `/desk/items/${ID}`, { doneWhen: { $set: 1 } })).status).toBe(400);
  expect((await deskReq('PATCH', `/desk/items/${ID}`, { doneWhen: 'x'.repeat(301) })).status).toBe(400);
  const res = await deskReq<any>('PATCH', `/desk/items/${ID}`, { doneWhen: 'Hedy confirms the customer uploaded a JPEG in prod' });
  expect(res.status).toBe(200);
  expect(res.body).toMatchObject({ doneWhen: 'Hedy confirms the customer uploaded a JPEG in prod', doneWhenBy: 'raj' });
  await InboxItems.updateOne({ _id: ID }, { $push: { pendingSignals: { kind: 'linear', text: 'moved', at: new Date(0) } } } as never);
  __triageTest.setModel(async ({ system, user }) => {
    const data = JSON.parse(user.split('\n')[1]!);
    if (!system.startsWith('You are the one triage')) return { text: system.includes('join is the default') ? '{"groups":[]}' : '{"items":[]}', inputTokens: 1, outputTokens: 1 };
    views.push(...data.items);
    return { text: JSON.stringify({ items: data.items.map((v: View) => ({ id: v.id, doneWhen: 'Model tries to replace it', raisedBy: 'customer via Hedy', doneWhenCheck: `Unmet: ${v.doneWhen}`,
      action: 'keep', openAsk: false, owedAsk: null, reason: 'Waiting for Hedy', nextOwner: 'Hedy' })) }), inputTokens: 1, outputTokens: 1 };
  });
  await itemTriagePass(RAJ, '0');
  expect(views[0]).toMatchObject({ doneWhen: 'Hedy confirms the customer uploaded a JPEG in prod', doneWhenBy: 'raj' });
  expect(await InboxItems.findOne({ _id: ID })).toMatchObject({ doneWhen: 'Hedy confirms the customer uploaded a JPEG in prod', doneWhenBy: 'raj' });
  // clearing hands it back to the model
  expect((await deskReq<any>('PATCH', `/desk/items/${ID}`, { doneWhen: '' })).body.doneWhenBy ?? null).toBe(null);
});

test("a Raj done-when edit that lands during the model call survives the AI write; the rest of the decision still applies", async () => {
  await seed('C0APPFB001', '#app-feedback', [msg(1, 'U0HEDY', 'Hedy', 'customer wants JPEG uploads')], { prState: 'open' } as Partial<InboxGithubSource>,
    { pendingSignals: [{ kind: 'linear', text: 'moved', at: new Date(0) }] } as Partial<InboxItemDoc>);
  let system = '';
  __triageTest.setModel(async ({ system: sys, user }) => {
    const data = JSON.parse(user.split('\n')[1]!);
    if (!sys.startsWith('You are the one triage')) return { text: sys.includes('join is the default') ? '{"groups":[]}' : '{"items":[]}', inputTokens: 1, outputTokens: 1 };
    system = sys;
    expect((await deskReq('PATCH', `/desk/items/${ID}`, { doneWhen: 'Raj wrote this mid-call' })).status).toBe(200);
    return { text: JSON.stringify({ items: data.items.map((v: View) => ({ id: v.id, doneWhen: 'Model wrote this', raisedBy: 'customer via Hedy', doneWhenCheck: 'Unmet: nothing shipped',
      action: 'keep', openAsk: false, owedAsk: null, reason: 'Waiting', nextOwner: 'Hedy' })) }), inputTokens: 1, outputTokens: 1 };
  });
  await itemTriagePass(RAJ, '0');
  const doc = (await InboxItems.findOne({ _id: ID }))! as InboxItemDoc & { doneWhen?: string; raisedBy?: string };
  expect(doc).toMatchObject({ doneWhen: 'Raj wrote this mid-call', doneWhenBy: 'raj', raisedBy: 'customer via Hedy' });
  expect(doc.pendingSignals ?? []).toHaveLength(0);
  expect((doc.decisions!.at(-1) as unknown as { doneWhenCheck: string }).doneWhenCheck).toContain('Unmet');
  expect(system).toContain('inMain null means unknown');
});

test('decision and summary run on their own configured models; the view is compact with the original ask always in it', async () => {
  const many = [msg(1, 'U0HEDY', 'Hedy', 'customer asked for JPEG uploads'), ...Array.from({ length: 30 }, (_, i) => msg(i + 2, i % 2 ? RAJ : 'U0HEDY', i % 2 ? 'Raj' : 'Hedy', `update ${i + 2}`))];
  await seed('C0APPFB001', '#app-feedback', many, { prState: 'open', base: 'stage' } as Partial<InboxGithubSource>,
    { pendingSignals: [{ kind: 'linear', text: 'moved', at: new Date(0) }] } as Partial<InboxItemDoc>);
  smartModel(() => ({ doneWhen: 'Customer can upload JPEG in production', raisedBy: 'customer via Hedy' }));
  await itemTriagePass(RAJ, '0');
  expect(models.decide).toEqual(['decide-model-x']);
  expect(models.summary?.every(m => m === 'summary-model-y')).toBe(true);
  const v = views[0]!;
  expect(v.originalAsk?.text).toBe('customer asked for JPEG uploads');
  expect(v.recent.length).toBeLessThanOrEqual(10);
  expect(v.recent[0]!.text).toBe('update 31'); // newest first
  expect(v.channels).toEqual(['#app-feedback']);
});

test("Raj's outgoing ask in a DM after a closed matter opens a NEW matter waiting on the other person; the closed one does not swallow it", async () => {
  const DM = 'D0LINUS01', conv = `${DM}:dm`, LINUS = 'U0LINUS';
  const old = [msg(1, RAJ, 'Raj', 'https://github.com/acme/web/pull/2103'), msg(2, LINUS, 'Linus', 'approved')];
  const slack: InboxSlackSource = { kind: 'slack', id: itemKey('dm-old'), conversationId: conv, channel: DM, threadTs: null, fromTs: ts(1), toTs: ts(2), messageTs: [ts(1), ts(2)],
    sourceMessages: old, permalink: 'x', label: 'Linus', participantIds: [LINUS] };
  await InboxItems.insertOne({ _id: ID, title: 'web#2103 review', summary: 's', state: 'done', why: 'You marked it done', project: null, taskRef: null, sources: [slack],
    lastActivityTs: ts(2), closedAt: new Date(), closedBy: 'owner', closedAtTs: ts(2) });
  const fresh = [msg(5, RAJ, 'Raj', '<https://github.com/Acme/api/pull/1205>'), msg(6, RAJ, 'Raj', 'also can you check the export job?')];
  await SlackThreads.insertOne({ _id: conv, channel: DM, channelKind: 'im', channelName: 'Linus', threadTs: null, title: 't', participants: [{ id: LINUS, name: 'Linus' }],
    messages: [...old, ...fresh], messageCount: 4, lastTs: ts(6), lastInboundTs: ts(2), lastOutboundTs: ts(6), reason: 'dm', closedAt: null, closedAtTs: null, project: null,
    projectSource: null, taskRef: null, feedbackRef: null, itemTriage: { through: ts(2) }, checkedAt: new Date(), createdAt: new Date(), updatedAt: new Date() });
  let groupingSystem = '';
  __triageTest.setModel(async ({ system, user }) => {
    const data = JSON.parse(user.split('\n')[1]!);
    if (system.includes('join is the default')) {
      groupingSystem = system;
      return { text: JSON.stringify({ groups: [
        { messages: [1], action: 'new', itemId: null, title: 'api#1205 review', summary: 'You asked Linus to review api#1205', state: 'waiting', why: 'Waiting on Linus', project: null, taskRef: null },
        { messages: [2], action: 'new', itemId: null, title: 'Export job check', summary: 'You asked Linus to check the export job', state: 'waiting', why: 'Waiting on Linus', project: null, taskRef: null },
      ] }), inputTokens: 1, outputTokens: 1 };
    }
    if (system.startsWith('You are the one triage')) {
      views.push(...data.items);
      return { text: JSON.stringify({ items: data.items.map((v: View) => ({ id: v.id, doneWhen: /1205/.test(v.originalAsk?.text ?? '') ? 'Linus reviews api#1205 and it merges' : 'Linus checks the export job',
        raisedBy: 'you', doneWhenCheck: 'Unmet: Linus has not answered', action: 'keep', openAsk: false, owedAsk: null, reason: 'Waiting on Linus', nextOwner: 'Linus' })) }), inputTokens: 1, outputTokens: 1 };
    }
    return { text: '{"items":[]}', inputTokens: 1, outputTokens: 1 };
  });
  await itemTriagePass(RAJ, '0');
  expect(groupingSystem).toContain("Raj's own outgoing ask");
  const all = await InboxItems.find({}).sort({ lastActivityTs: 1 }).toArray() as (InboxItemDoc & { doneWhen?: string })[];
  expect(all.map(i => [i.title, i.state])).toEqual([['web#2103 review', 'done'], ['api#1205 review', 'waiting'], ['Export job check', 'waiting']]);
  expect((all[0]!.sources[0] as InboxSlackSource).messageTs).toEqual([ts(1), ts(2)]);
  expect(all[1]).toMatchObject({ doneWhen: 'Linus reviews api#1205 and it merges', raisedBy: 'you', nextOwner: 'Linus' });
  expect(all[1]!.sources.some(s => s.kind === 'github' && s.prNumber === 1205)).toBe(true);
});

test('a close written by a script or agent is not a manual Done: the decision can reopen it; a Desk click still holds', async () => {
  const messages = [msg(1, 'U0ADA', 'Ada', 'can you send the export?')];
  for (const [closedBy, expected] of [['system', 'needs_you'], ['owner', 'done']] as const) {
    await reset();
    await seed('C0SWEEP001', '#ops', messages, { prState: 'open' }, { state: 'done', closedBy, closedAt: new Date(), closedAtTs: ts(1), why: 'You marked it done',
      pendingSignals: [{ kind: 'recheck', text: 'bulk sweep close', at: new Date(0) }] } as Partial<InboxItemDoc>);
    __triageTest.setModel(async ({ system, user }) => {
      const data = JSON.parse(user.split('\n')[1]!);
      if (!system.startsWith('You are the one triage')) return { text: system.includes('join is the default') ? '{"groups":[]}' : '{"items":[]}', inputTokens: 1, outputTokens: 1 };
      return { text: JSON.stringify({ items: data.items.map((v: View) => ({ id: v.id, doneWhen: 'Ada has the export', raisedBy: 'teammate Ada', doneWhenCheck: 'Unmet: no export sent',
        action: 'needs_you', openAsk: true, owedAsk: 'can you send the export?', reason: 'Ada still waits for the export', nextOwner: 'raj' })) }), inputTokens: 1, outputTokens: 1 };
    });
    await itemTriagePass(RAJ, '0');
    expect([closedBy, (await InboxItems.findOne({ _id: ID }))!.state]).toEqual([closedBy, expected]);
  }
});
