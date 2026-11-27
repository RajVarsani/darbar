import { expect, test } from 'bun:test';
import { runInNewContext } from 'node:vm';
import type { SlackInboxMessage, SlackInboxState } from '@darbar/core';
import { dmTaskEvidence, workItemEvidence } from './slack-work-item';

const html = await Bun.file(new URL('../web/inbox.html', import.meta.url)).text();
const script = html.match(/<script id="work-items">([\s\S]*?)<\/script>/)![1];
type Fixture = ReturnType<typeof thread>;
type Item = { lead: Fixture; threads: Fixture[]; sources: Fixture[] };
const { groupWorkItems: group, matchingWorkItems: match }: {
  groupWorkItems: (rows: Fixture[], reductions?: Record<string, number>) => Item[];
  matchingWorkItems: (items: Item[], accepts: (row: Fixture) => boolean, query: string, scope?: 'open' | 'done') => Item[];
} = runInNewContext(`${script}\n({groupWorkItems, matchingWorkItems})`);

const projects = new Map([['DAR', { prefix: 'DAR', capId: 'sample-cap' }]]);
const pr = 'https://github.com/example/widgets/pull/17';
const message = (text: string, ts = '100.0'): SlackInboxMessage => ({ text, ts, via: null, user: 'USAMPLE', userName: 'Example' });
const evidence = (messages: SlackInboxMessage[], threadTs: string | null = messages[0]?.ts ?? null, taskRef: string | null = null) =>
  workItemEvidence({ messages, threadTs, taskRef }, projects);
const ref = (text: string, taskRef: string | null = null) => evidence([message(text)], '100.0', taskRef).workItemKey;

function thread(id: string, text: string, state: SlackInboxState = 'needs_reply', lastTs = '100.0', override: 'done' | 'reopened' | null = null, threadTs: string | null = lastTs, messages = [message(text, lastTs)]) {
  return { id, channel: id, channelName: id, threadTs, lastTs, state, override, ...evidence(messages, threadTs),
    title: text, participants: [], messages };
}

test('the same current PR review groups across channels and keeps both original targets', () => {
  const dm = thread('D1', `<@USAMPLE> Can you review <${pr}?x=1|widgets PR>?`);
  const channel = thread('C1', `Please review this ${pr}/files#diff-sample`, 'waiting', '105.0');
  expect(dm.workItemKey).toBe(channel.workItemKey);
  const items = group([dm, channel]);
  expect(items).toHaveLength(1);
  expect(items[0]!.lead).toBe(dm);
  expect(items[0]!.threads).toEqual([dm, channel]);
});

test('an old PR, an unrelated ask citing it, and a message with two PRs stay separate', () => {
  const review = thread('D1', `Review ${pr}`, 'done', '90.0', 'done');
  const fresh = thread('C1', `Can you investigate webhooks? Old context: ${pr}`);
  const ambiguous = thread('C2', `Review ${pr} and ${pr.replace('/17', '/18')}`);
  expect(ambiguous.workItemKey).toBeNull();
  expect(evidence([message(`Review ${pr}`), message('Can you investigate webhooks?', '105.0')]).workItemKey).toBeNull();
  expect(group([review, fresh, ambiguous]).map(item => item.lead.state)).toEqual(['needs_reply', 'needs_reply', 'done']);
});

test('repository, issue type, provider and Linear workspace each affect identity', () => {
  const rows = [
    thread('C1', `Review ${pr}`),
    thread('C2', `Review ${pr.replace('widgets', 'gadgets')}`),
    thread('C3', pr.replace('/pull/', '/issues/')),
    thread('C4', 'https://linear.app/example/issue/DAR-17/example-title'),
    thread('C5', 'https://linear.app/another/issue/DAR-17/example-title'),
    thread('C6', 'Please see DAR-17'),
  ];
  expect(group(rows)).toHaveLength(rows.length);
  expect(rows.every(row => row.workItemKey)).toBe(true);
  expect(ref('Please see', 'DAR-17')).toBe(rows[5]!.workItemKey);
  expect(ref('https://another.example/issue/DAR-17')).toBeNull();
  expect(ref('Please see DAR-18', 'DAR-17')).toBeNull();
});

test('a shared issue reference does not merge different asks', () => {
  for (const issue of ['DAR-17', 'https://linear.app/example/issue/DAR-17/example-title', pr.replace('/pull/', '/issues/')]) {
    const fix = thread('fix', `Please fix the import on ${issue}`);
    const repeat = thread('repeat', `Could you fix the import on ${issue}?`);
    const report = thread('report', `Can you send the finance report? ${issue} is background only`);
    expect(group([fix, repeat, report])).toHaveLength(2);
  }
});

test('closing one source never closes a newer or otherwise outstanding ask from another source', () => {
  const closed = thread('C1', `Review ${pr}`, 'done', '200.0', 'done');
  const older = thread('C2', `Review ${pr}`);
  const newer = { ...older, lastTs: '300.0' };
  expect(group([closed, older])[0]!.lead).toBe(older);
  expect(group([closed, newer])[0]!.lead).toBe(newer);
  const bothClosed = { ...newer, state: 'done' as const, override: 'done' as const };
  expect(group([closed, bothClosed])[0]!.lead.state).toBe('done');
  const reopened = { ...bothClosed, state: 'needs_reply' as const, override: 'reopened' as const };
  expect(group([closed, reopened])[0]!.lead).toBe(reopened);
});

test('repeat records for the exact same Slack target count once and use the latest snapshot', () => {
  const original = thread('C1', 'An ask');
  const done = { ...original, id: 'legacy', state: 'done' as const, override: 'done' as const };
  const [item] = group([original, done]);
  expect(item!.lead).toBe(done);
  expect(item!.sources).toHaveLength(1);
  expect(item!.threads).toHaveLength(2);
  const changed = { ...original, lastTs: '105.0' };
  expect(group([done, changed])[0]!.lead).toBe(changed);
  const differentThread = { ...done, threadTs: '99.0' };
  expect(group([original, { ...differentThread, messages: [message('Different ask', '99.0')], lastTs: '99.0' }])).toHaveLength(2);
});

test('All, the source filters and the status columns count items within the supplied scope', () => {
  const active = thread('D1', `Review ${pr}`, 'needs_reply');
  const linked = thread('C1', `Review ${pr}`, 'done');
  const unrelated = thread('C2', 'Another ask', 'waiting');
  const items = group([active, linked, unrelated]);
  expect(match(items, () => true, '')).toHaveLength(2);
  const channels = match(items, row => row.channel.startsWith('C'), 'C1');
  expect(channels).toHaveLength(1);
  expect(channels[0]!.lead.state).toBe('needs_reply');
  expect(match(items, row => row.channel.startsWith('D'), 'C1')).toHaveLength(0);
  expect(match(items, () => true, '', 'open')).toHaveLength(2);
  expect(match(items, () => true, '', 'done')).toHaveLength(0);
  const projectItems = group([linked, unrelated]);
  expect(match(projectItems, () => true, '', 'done')).toHaveLength(1);
  expect(projectItems.map(item => item.lead.state).sort()).toEqual(['done', 'waiting']);
  expect(projectItems.flatMap(item => item.threads).some(row => row.id === active.id)).toBe(false);
});

test('a standalone reply and the thread containing it share one exact Slack message', () => {
  const root = message('Investigate the import failure', '100.000001');
  const reply = message('Can you check the staging import?', '101.000002');
  const parent = thread('parent', reply.text, 'waiting', reply.ts, null, root.ts, [root, reply]);
  const duplicate = { ...thread('reply', reply.text, 'needs_reply', reply.ts), channel: parent.channel };
  const otherChannel = thread('unrelated', reply.text, 'needs_reply', reply.ts);
  const reductions = {};
  const items = group([duplicate, otherChannel, parent], reductions);
  expect(items).toHaveLength(2);
  expect(items.find(item => item.lead === duplicate)?.threads).toEqual([duplicate, parent]);
  expect(reductions).toEqual({ sharedMessage: 1 });
});

test('a DM stream matches the thread for its current message without merging old topics', () => {
  const older = message('Check the widget import', '100.000001');
  const latest = message('Can you deploy the billing change?', '102.000001');
  const response = message('The deploy is running', '103.000001');
  const oldThread = thread('old', older.text, 'waiting', older.ts);
  const activeThread = { ...thread('active', latest.text, 'waiting', response.ts, null, latest.ts, [latest, response]), channel: oldThread.channel };
  const dm = { ...thread('dm', latest.text, 'needs_reply', latest.ts, null, null, [older, latest]), channel: oldThread.channel };
  const reductions = {};
  expect(group([oldThread, activeThread, dm], reductions).map(item => item.threads.length).sort()).toEqual([1, 2]);
  expect(reductions).toEqual({ dmOverlap: 1 });
  const newAsk = message('Retry the identity sync', '104.000001');
  const changedDm = { ...dm, lastTs: newAsk.ts, messages: [...dm.messages, newAsk] };
  expect(group([oldThread, activeThread, changedDm])).toHaveLength(3);
  const outbound = { ...newAsk, via: 'raj' as const };
  expect(group([oldThread, activeThread, { ...changedDm, messages: [...dm.messages, outbound] }])).toHaveLength(3);
  const oldLinkedDm = evidence([message(`Review ${pr}`), outbound], null);
  expect(oldLinkedDm.workItemKey).toBeNull();
  expect(evidence([older, latest], null, 'DAR-17').workItemKey).toBeNull();
});

test('Slack permalinks match the precise message and distinguish follow-ups from citations', () => {
  const rootTs = '1790000000.100002';
  const replyTs = '1790000100.123456';
  const target = { ...thread('target', 'Rolling deploy fails in staging', 'waiting', replyTs, null, rootTs,
    [message('Can you check the rollout?', rootTs), message('Rolling deploy fails in staging', replyTs)]), channel: 'CEXAMPLE' };
  const link = 'https://example.slack.com/archives/CEXAMPLE/p1790000100123456?thread_ts=1790000000.100002';
  const pointer = thread('pointer', `<@USAMPLE> Same issue as <${link}|reply>.`);
  const citation = thread('citation', `Can you audit the release checklist? Context: ${link}`);
  const wrongHost = thread('host', `Same issue as ${link.replace('.slack.com', '.slack.com.example')}`);
  const otherMessage = thread('other', `Same issue as ${link.replace('p1790000100123456', 'p1790000100123457')}`);
  const reductions = {};
  expect(group([target, pointer, citation, wrongHost, otherMessage], reductions)).toHaveLength(4);
  expect(reductions).toEqual({ slackPermalink: 1 });
  expect(group([{ ...target, messages: target.messages.slice(0, 1) }, pointer])).toHaveLength(2);
  const followUp = message('Any update on this thread?', '1790000200.123457');
  const continued = thread('continued', followUp.text, 'waiting', followUp.ts, null, pointer.threadTs, [...pointer.messages, followUp]);
  const inherited = {};
  expect(group([target, continued], inherited)).toHaveLength(1);
  expect(inherited).toEqual({ inheritedReference: 1 });
});

test('a single root reference carries through a matching follow-up, but stops after a pivot', () => {
  const root = message(`<@USAMPLE> Could you review <${pr}|the PR>?`, '100.0');
  const followUp = message('Can you review this again?', '105.0');
  const repeat = thread('repeat', `Please review ${pr}`);
  const continued = thread('continued', followUp.text, 'waiting', followUp.ts, null, root.ts, [root, followUp]);
  const reductions = {};
  expect(continued.workItemInherited).toBe(true);
  expect(group([repeat, continued], reductions)).toHaveLength(1);
  expect(reductions).toEqual({ inheritedReference: 1 });
  const differentAction = message('Can you merge this?', followUp.ts);
  expect(evidence([root, differentAction]).workItemKey).toBeNull();
  expect(evidence([root, message('Can you check the unrelated webhook?', '103.0'), followUp]).workItemKey).toBeNull();
  expect(evidence([root, message(`Pushed ${pr.replace('/17', '/18')}`, '103.0'), followUp]).workItemKey).toBeNull();
  expect(evidence([followUp], root.ts).workItemKey).toBeNull();
  expect(evidence([message('Check DAR-17 and DAR-18', root.ts), message('Any update on this ticket?', followUp.ts)]).workItemKey).toBeNull();
  expect(evidence([message('Check DAR-17', root.ts), message('Any update on this ticket?', followUp.ts)]).workItemKey).toBe(ref('Check DAR-17'));
});

test('short status checks preserve the original group unless the thread changed subject', () => {
  const root = message(`Review ${pr}`);
  const ping = message('Any update?', '105.0');
  const repeat = thread('repeat', `Please review ${pr}`);
  const continued = thread('continued', ping.text, 'needs_reply', ping.ts, null, root.ts, [root, ping]);
  expect(group([repeat, continued])).toHaveLength(1);
  expect(evidence([root, message('Can you send the finance report?', '103.0'), ping]).workItemKey).toBeNull();
});

test('a DM source cannot use a link and overlap to bridge two distinct threads', () => {
  const oldRoot = '1790000000.000001';
  const dmTs = '1790000100.000001';
  const older = { ...thread('first', 'Check the database import', 'needs_reply', oldRoot), channel: 'CEXAMPLE' };
  const pointer = message('https://example.slack.com/archives/CEXAMPLE/p1790000000000001', dmTs);
  const dm = thread('stream', pointer.text, 'needs_reply', dmTs, null, null, [pointer]);
  const root = message('What is the deployment status?', '1790000099.000001');
  const nearer = { ...thread('nearer', root.text, 'waiting', '1790000101.000001', null, root.ts,
    [root, pointer, message('Monitoring the deploy', '1790000101.000001')]), channel: dm.channel };
  expect(group([older, dm, nearer])).toHaveLength(3);
  expect(group([nearer, older, dm])).toHaveLength(3);
});

test('DM completion evidence requires a task reference that scopes the request', () => {
  const href = '/p/sample-cap#/t/DAR-17';
  for (const title of [`Can you record a separate audio version? Earlier work: ${href}`, `Please send a recording. See ${href} for an example.`,
    'Can you record a separate audio version? It is for DAR-17 only as context.']) {
    expect(dmTaskEvidence({ title, taskRef: null }, projects)).toBeNull();
  }
  for (const title of [`Can you send a recording for <${href}|this task>?`, 'Can you send a recording for DAR-17?', href]) {
    expect(dmTaskEvidence({ title, taskRef: null }, projects)).toBe('DAR-17');
  }
});
