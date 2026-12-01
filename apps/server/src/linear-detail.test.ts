import { afterAll, afterEach, beforeEach, expect, test } from 'bun:test';
import { InboxItems } from '@darbar/core';
import type { InboxItemDoc } from '@darbar/core';
import { api, req, reset, teardown } from './test-harness';
import { __linearDetailTest, buildIssueDetail } from './linear-detail';
import { setLinearClient } from './linear-sync';
import type { LinearClient } from './linear';
import { mentionSources, prsFinished } from './item-sources';

const ITEM = 'a'.repeat(32), OTHER = 'b'.repeat(32), LIN = 'c'.repeat(32), PROJ = 'd'.repeat(32), GH = 'e'.repeat(32), FOLDED = '9'.repeat(32);
const u = (name: string) => ({ name, displayName: name.toLowerCase(), avatarUrl: `https://avatars.slack-edge.com/${name}.png` });
const st = (name: string, type: string, color = '#26b5ce') => ({ name, type, color });
const ISSUE = {
  id: 'uuid-1', identifier: 'PLAT-1008', title: 'User pickers read from worker', description: '## Goal\n\n- drop **api**', url: 'https://linear.app/acme/issue/PLAT-1008/x',
  priority: 2, priorityLabel: 'High', estimate: 3, dueDate: '2026-12-10', createdAt: '2026-11-29T10:00:00.000Z', updatedAt: '2026-12-01T10:00:00.000Z',
  startedAt: '2026-11-30T10:00:00.000Z', completedAt: null, canceledAt: null, archivedAt: null,
  state: st('Review', 'started'), team: { key: 'ENG', name: 'Engineering' }, project: { name: 'Move billing', slugId: '0a1b2c3d4e5f', url: 'https://linear.app/acme/project/move-billing-0a1b2c3d4e5f' },
  cycle: { number: 8, name: null, startsAt: '2026-11-30T00:00:00.000Z', endsAt: '2026-12-14T00:00:00.000Z' },
  assignee: u('Linus'), creator: u('Raj'), labels: { nodes: [{ name: 'backend', color: '#0e8a16' }, { name: 'odd', color: 'red' }] },
  parent: { identifier: 'PLAT-1000', title: 'Epic', url: 'https://linear.app/x/issue/PLAT-1000', state: st('In Progress', 'started') },
  children: { nodes: [{ identifier: 'PLAT-1009', title: 'Child', url: 'https://linear.app/x/issue/PLAT-1009', state: st('Todo', 'unstarted', '#e2e2e2'), assignee: null }] },
  attachments: { nodes: [
    { id: 'at1', title: 'refactor(identity): user picker', subtitle: 'Acme/web#2108', url: 'https://github.com/Acme/web/pull/2108', sourceType: 'github', createdAt: '2026-11-30T11:00:00.000Z' },
    { id: 'at2', title: 'Spec', subtitle: null, url: 'javascript:alert(1)', sourceType: 'notion', createdAt: '2026-11-30T11:00:00.000Z' },
  ] },
  comments: { nodes: [
    { id: 'c1', body: 'Looks right', createdAt: '2026-11-30T12:00:00.000Z', editedAt: null, url: 'https://linear.app/x/issue/PLAT-1008#comment-c1', user: u('Raj'), parent: null },
    { id: 'c2', body: 'Thanks', createdAt: '2026-11-30T12:30:00.000Z', editedAt: '2026-11-30T12:31:00.000Z', url: 'https://linear.app/x/issue/PLAT-1008#comment-c2', user: u('Linus'), parent: { id: 'c1' } },
    { id: 'c3', body: 'orphan reply', createdAt: '2026-11-30T13:00:00.000Z', editedAt: null, url: null, user: null, parent: { id: 'gone' } },
  ] },
  history: { nodes: [
    { id: 'h1', createdAt: '2026-11-30T09:00:00.000Z', actor: u('Raj'), fromState: st('Todo', 'unstarted'), toState: st('In Progress', 'started'), fromAssignee: null, toAssignee: u('Linus'), fromPriority: 0, toPriority: 2, addedLabels: [{ name: 'backend', color: '#0e8a16' }], removedLabels: null, fromEstimate: null, toEstimate: null, fromDueDate: null, toDueDate: null, fromTitle: null, toTitle: null, fromProject: null, toProject: null, fromCycle: null, toCycle: { number: 8, name: null }, fromParent: null, toParent: null, archived: null },
    { id: 'h2', createdAt: '2026-11-30T09:30:00.000Z', actor: null, fromState: null, toState: null, fromAssignee: null, toAssignee: null, fromPriority: null, toPriority: null, addedLabels: null, removedLabels: null, fromEstimate: null, toEstimate: null, fromDueDate: null, toDueDate: null, fromTitle: null, toTitle: null, fromProject: null, toProject: null, fromCycle: null, toCycle: null, fromParent: null, toParent: null, archived: null },
  ] },
};
const PROJECT = {
  id: 'p1', name: 'Move billing and invoices', slugId: '0a1b2c3d4e5f', url: 'https://linear.app/acme/project/move-billing-and-invoices-0a1b2c3d4e5f',
  description: 'Short', content: '# Plan\n\nMove it.', color: '#4cb782', icon: 'Rocket', priority: 2, progress: 0.68, health: 'atRisk', startDate: '2026-11-01', targetDate: '2026-12-20',
  createdAt: '2026-10-01T10:00:00.000Z', updatedAt: '2026-12-01T10:00:00.000Z', completedAt: null, canceledAt: null,
  status: st('In Progress', 'started'), lead: u('Linus'), members: { nodes: [u('Linus'), u('Raj')] }, teams: { nodes: [{ key: 'ENG', name: 'Engineering' }] },
  projectMilestones: { nodes: [{ id: 'm2', name: 'Cutover', description: null, targetDate: '2026-12-15', sortOrder: 2 }, { id: 'm1', name: 'Design', description: 'doc', targetDate: '2026-11-15', sortOrder: 1 }] },
  projectUpdates: { nodes: [{ id: 'pu1', body: 'On track', health: 'onTrack', createdAt: '2026-11-28T10:00:00.000Z', url: 'https://linear.app/x/project/y/updates', user: u('Linus') }] },
  issues: { nodes: [{ identifier: 'PLAT-1008', title: 'User pickers', url: 'https://linear.app/x/issue/PLAT-1008', state: st('Review', 'started'), assignee: u('Linus') }] },
};
const item = (id: string, sources: InboxItemDoc['sources']): InboxItemDoc => ({
  _id: id, title: 't', summary: 's', state: 'waiting', why: '', project: null, taskRef: null, sources, lastActivityTs: '1796040000.000000', closedAt: null, closedBy: null,
});
const linSrc = (id: string, over: Record<string, unknown> = {}) => ({ kind: 'linear' as const, id, identifier: 'PLAT-1008', event: 'mention' as const, detail: 'linked in Slack', permalink: 'https://linear.app/issue/PLAT-1008', label: 'PLAT-1008', ...over });
let calls: string[] = [];
const client = (over: Partial<LinearClient> = {}) => setLinearClient({
  issueDetail: async (id: string) => { calls.push('issue:' + id); return ISSUE; },
  projectDetail: async (slug: string) => { calls.push('project:' + slug); return PROJECT; },
  ...over,
} as unknown as LinearClient);
const path = (i: string, s: string, q = '') => `/desk/items/${i}/sources/${s}/linear${q}`;

beforeEach(async () => {
  await reset();
  __linearDetailTest.reset();
  calls = [];
  await InboxItems.insertMany([
    item(ITEM, [linSrc(LIN, { absorbedIds: [FOLDED] }), linSrc(PROJ, { identifier: 'project:0a1b2c3d4e5f', entity: 'project', slugId: '0a1b2c3d4e5f', label: 'Move Billing' }),
      { kind: 'github', id: GH, repo: 'a/b', prNumber: 1, permalink: 'x', label: 'a/b#1' }]),
    item(OTHER, [linSrc('f'.repeat(32), { identifier: 'PLAT-1' })]),
  ]);
  client();
});
afterEach(() => setLinearClient(null));
afterAll(teardown);

test('issue detail: header fields, lists, linked PRs, and a chronological timeline with replies and history', async () => {
  const res = await req<any>('GET', path(ITEM, LIN));
  expect(res.status).toBe(200);
  const b = res.body;
  expect(b).toMatchObject({ itemId: ITEM, sourceId: LIN, kind: 'issue', cached: false, identifier: 'PLAT-1008', title: 'User pickers read from worker', description: '## Goal\n\n- drop **api**',
    state: { name: 'Review', type: 'started', color: '#26b5ce' }, priority: { value: 2, label: 'High' }, estimate: 3, dueDate: '2026-12-10',
    assignee: { name: 'linus', avatarUrl: 'https://avatars.slack-edge.com/Linus.png' }, creator: { name: 'raj' }, team: { key: 'ENG', name: 'Engineering' },
    project: { name: 'Move billing', slugId: '0a1b2c3d4e5f' }, cycle: { number: 8, name: null }, parent: { identifier: 'PLAT-1000', state: { name: 'In Progress' } } });
  expect(b.labels).toEqual([{ name: 'backend', color: '#0e8a16' }, { name: 'odd', color: null }]);
  expect(b.children).toEqual([{ identifier: 'PLAT-1009', title: 'Child', url: 'https://linear.app/x/issue/PLAT-1009', state: { name: 'Todo', type: 'unstarted', color: '#e2e2e2' }, assignee: null }]);
  expect(b.attachments.map((a: any) => a.url)).toEqual(['https://github.com/Acme/web/pull/2108', null]);
  expect(b.linkedPrs).toEqual([{ repo: 'acme/web', number: 2108, url: 'https://github.com/Acme/web/pull/2108', title: 'refactor(identity): user picker' }]);
  expect(b.timeline.map((e: any) => [e.type, e.id])).toEqual([['history', 'h1'], ['comment', 'c1'], ['comment', 'c3']]);
  expect(b.timeline[0].changes).toEqual([
    { field: 'state', from: { name: 'Todo', type: 'unstarted', color: '#26b5ce' }, to: { name: 'In Progress', type: 'started', color: '#26b5ce' } },
    { field: 'assignee', from: null, to: { name: 'linus', avatarUrl: 'https://avatars.slack-edge.com/Linus.png' } },
    { field: 'priority', from: 'No priority', to: 'High' },
    { field: 'labels', added: [{ name: 'backend', color: '#0e8a16' }], removed: [] },
    { field: 'cycle', from: null, to: 'Cycle 8' },
  ]);
  expect(b.timeline[1]).toMatchObject({ type: 'comment', body: 'Looks right', replies: [{ id: 'c2', body: 'Thanks', editedAt: '2026-11-30T12:31:00.000Z' }] });
  expect(b.timeline[2]).toMatchObject({ author: null, replies: [] });
  expect(b.truncated).toEqual({ comments: false, history: false, children: false, attachments: false });
  expect(calls).toEqual(['issue:PLAT-1008']);
});

test('project detail: lead, members, progress, milestones in order, updates and its issues; the ref is the stored slug id', async () => {
  const res = await req<any>('GET', path(ITEM, PROJ));
  expect(res.status).toBe(200);
  expect(res.body).toMatchObject({ kind: 'project', name: 'Move billing and invoices', slugId: '0a1b2c3d4e5f', progress: 0.68, health: 'atRisk', targetDate: '2026-12-20',
    status: { name: 'In Progress', type: 'started' }, lead: { name: 'linus' }, content: '# Plan\n\nMove it.', color: '#4cb782' });
  expect(res.body.members.map((m: any) => m.name)).toEqual(['linus', 'raj']);
  expect(res.body.milestones.map((m: any) => m.name)).toEqual(['Design', 'Cutover']);
  expect(res.body.updates).toMatchObject([{ id: 'pu1', health: 'onTrack', author: { name: 'linus' } }]);
  expect(res.body.issues).toMatchObject([{ identifier: 'PLAT-1008', state: { name: 'Review' }, assignee: { name: 'linus' } }]);
  expect(calls).toEqual(['project:0a1b2c3d4e5f']);
});

test('cache five minutes, refresh=1 rate limited, an old answer survives an outage, errors leak nothing, missing is 404', async () => {
  expect((await req('GET', path(ITEM, LIN))).status).toBe(200);
  expect((await req<any>('GET', path(ITEM, LIN))).body.cached).toBe(true);
  expect((await req<any>('GET', path(ITEM, LIN, '?refresh=1'))).body.cached).toBe(true);
  expect(calls).toHaveLength(1);
  client({ issueDetail: async () => { throw new Error('linear: bad key lin_api_SECRET'); } });
  __linearDetailTest.reset();
  const down = await req('GET', path(ITEM, LIN));
  expect(down.status).toBe(502);
  expect(JSON.stringify(down.body)).not.toContain('lin_api_');
  client({ issueDetail: async () => null });
  expect((await req('GET', path(ITEM, LIN))).status).toBe(404);
  setLinearClient(null);
  expect((await req('GET', path(ITEM, LIN))).status).toBe(503);
  client({ issueDetail: undefined });
  expect((await req('GET', path(ITEM, LIN))).status).toBe(503);
});

test('local only: refused with x-forwarded-host, even empty', async () => {
  for (const headers of [{ 'x-forwarded-host': 'darbar.example.com' }, { 'x-forwarded-host': '' }]) {
    expect((await api.request(path(ITEM, LIN), { headers })).status).toBe(403);
  }
  expect(calls).toEqual([]);
});

test('the source must belong to the item and be a Linear source; ids are validated; a folded id works', async () => {
  expect((await req('GET', path(OTHER, LIN))).status).toBe(404);
  expect((await req('GET', path(ITEM, GH))).status).toBe(404);
  expect((await req('GET', path(ITEM, '1'.repeat(32)))).status).toBe(404);
  expect((await req('GET', path(ITEM, 'nope'))).status).toBe(400);
  expect((await req('GET', path(ITEM, FOLDED))).status).toBe(200);
  expect(calls).toEqual(['issue:PLAT-1008']);
});

test('Linear project URLs become sources and never block an auto-close; issue URLs are unchanged', () => {
  const found = mentionSources(['see <https://linear.app/acme/project/move-billing-and-invoices-from-acme-backend-0a1b2c3d4e5f/overview|the project> and https://linear.app/acme/issue/PLAT-1008/x',
    'again https://linear.app/acme/project/move-billing-and-invoices-from-acme-backend-0a1b2c3d4e5f']);
  expect(found.map(s => s.kind === 'linear' ? [s.identifier, s.entity ?? 'issue', s.slugId ?? null] : s.kind)).toEqual([
    ['PLAT-1008', 'issue', null], ['project:0a1b2c3d4e5f', 'project', '0a1b2c3d4e5f'],
  ]);
  const project = found.find(s => s.kind === 'linear' && s.entity === 'project')!;
  expect(project).toMatchObject({ label: 'Move Billing And Invoices From Acme Backend', permalink: 'https://linear.app/acme/project/move-billing-and-invoices-from-acme-backend-0a1b2c3d4e5f' });
  expect(mentionSources(['https://linear.app/acme/project/not-a-slug-id', 'https://linear.app/x/projects/foo-0a1b2c3d4e5f'])).toEqual([]);
  expect(prsFinished([{ kind: 'github', id: 'g', repo: 'a/b', prNumber: 1, permalink: 'x', label: 'x', prState: 'merged' }, project])).toBe(true);
});

test('shaping coerces bad data: unsafe URLs, colours and missing nodes', () => {
  const d = buildIssueDetail({ identifier: 'X-1', title: 5, url: 'javascript:1', state: { name: 'S', type: 't', color: 'nope' }, comments: null, history: { nodes: [null, 5] } });
  expect(d).toMatchObject({ identifier: 'X-1', title: '', url: null, state: { color: null }, timeline: [], labels: [], children: [] });
});
