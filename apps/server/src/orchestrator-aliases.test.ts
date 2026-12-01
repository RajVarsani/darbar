import { afterAll, expect, test } from 'bun:test';
import { api, req, reset, teardown } from './test-harness';
import { Projects } from '@darbar/core';
import type { Crew, CrewMember, Orchestrator, Project, ProjectAgent } from '@darbar/core';

afterAll(teardown);

const member: CrewMember = { name: 'builder', kind: 'helper', brief: 'Build tasks' };
const crew: Crew = [member];

function omitGenerated<T>(body: T): T {
  return JSON.parse(JSON.stringify(body, (key, value) =>
    ['_id', 'capId', 'boardUrl', 'createdAt', 'at', 'nextCursor'].includes(key) ? undefined : value));
}

test('every orchestrator route runs the legacy handler and returns the same successful result', async () => {
  const cases = [
    ['POST', '', { name: 'Fixture', prefix: 'TST', crew }],
    ['GET', '?archived=all'],
    ['PUT', '/order', { prefixes: ['TST'] }],
    ['GET', '/TST'],
    ['PATCH', '/TST', { charter: 'Updated charter', crew }],
    ['GET', '/TST/context'],
    ['GET', '/TST/events?limit=2'],
    ['GET', '/TST/inbox'],
    ['GET', '/TST/inbox/wait?waitMs=1'],
    ['POST', '/TST/crew', { ...member, name: 'reviewer' }],
    ['PATCH', '/TST/crew/builder', { brief: 'Update tasks' }],
    ['DELETE', '/TST/crew/builder'],
    ['POST', '/TST/stakeholders', { name: 'Writer' }],
    ['PATCH', '/TST/stakeholders/Owner', { role: 'editor' }],
    ['DELETE', '/TST/stakeholders/Owner'],
    ['POST', '/TST/pipeline/lanes', { lane: 'qa', manager: 'builder' }],
    ['PATCH', '/TST/pipeline/lanes/code-review', { label: 'Review' }],
    ['DELETE', '/TST/pipeline/lanes/code-review'],
    ['PATCH', '/TST/pipeline', { autoAdvance: false }],
    ['POST', '/TST/charter/append', { text: 'Run all tests.' }],
    ['GET', '/TST/proxy'],
    ['PATCH', '/TST/proxy', { public: ['/assets/'] }],
    ['PATCH', '/TST/proxy/enabled', { enabled: false }],
  ] as const;

  expect(api.routes.filter(route => route.path.startsWith('/orchestrators')).length).toBe(cases.length);

  for (const [method, suffix, body] of cases) {
    const legacySuffix = suffix.replace('/crew', '/agents');
    const oldTemplate = legacySuffix.split('?')[0]!.replace('/TST', '/:ref')
      .replace('/builder', '/:name').replace('/Owner', '/:name').replace('/code-review', '/:lane');
    const newTemplate = oldTemplate.replace('/agents', '/crew');
    const { handler } = api.routes.find(r => r.method === method && r.path === '/projects' + oldTemplate)!;
    expect(api.routes.find(r => r.method === method && r.path === '/orchestrators' + newTemplate)?.handler).toBe(handler);

    async function exercise(path: string, data: unknown, prepare: boolean) {
      if (prepare) await reset();
      if (prepare && (method !== 'POST' || suffix)) {
        expect((await req('POST', '/projects', {
          name: 'Fixture', prefix: 'TST', agents: crew, stakeholders: [{ name: 'Owner' }],
          pipeline: { reviews: [{ lane: 'code-review', manager: 'builder' }] },
          proxy: { prefix: 'alias-fixture', target: 'http://127.0.0.1:3010', public: ['/'], enabled: false },
        })).status).toBe(200);
      }
      const response = await req(method, path, data);
      expect(response.status).toBe(200);
      return omitGenerated(response.body);
    }
    const legacyBody = body && 'crew' in body ? { ...body, crew: undefined, agents: body.crew } : body;
    const legacy = await exercise('/projects' + legacySuffix, legacyBody, true);
    expect(await exercise('/orchestrators' + suffix, body, method !== 'GET')).toEqual(legacy);
  }
});

test('crew fields round-trip through both names and keep Mongo and share payloads compatible', async () => {
  await reset();
  const created = await req<Project & { crew: Crew }>('POST', '/orchestrators', {
    name: 'Alias fixture', prefix: 'TST', crew,
  });
  const stored: Orchestrator | null = await Projects.findOne({ prefix: 'TST' });
  expect(stored?.agents).toEqual(crew satisfies ProjectAgent[]);
  expect(stored).not.toHaveProperty('crew');

  const path = '/orchestrators/TST';
  const latest = async () => (await req('GET', path)).body;
  expect(await latest()).toMatchObject({ agents: crew, crew });
  expect((await req('GET', path + '/context')).body).toMatchObject({
    agents: crew, crew, configured: { agents: true, crew: true },
  });
  expect((await req('GET', path + '/inbox')).body).toMatchObject({ project: 'TST', orchestrator: 'TST' });
  const events = (await req<{ projectId: string; orchestratorId: string }[]>('GET', path + '/events')).body;
  expect(events[0]).toMatchObject({ projectId: created.body._id, orchestratorId: created.body._id });
  const edited = [{ ...member, brief: 'Review tasks' }];
  expect((await req('PATCH', '/projects/TST', { ...await latest(), agents: edited })).body)
    .toMatchObject({ crew: edited, agents: edited });
  expect((await req('PATCH', path, { ...await latest(), crew: [] })).body)
    .toMatchObject({ crew: [], agents: [] });
  expect((await req('PATCH', path, { crew, agents: edited })).status).toBe(400);

  const share = '/p/' + created.body.capId;
  const forwarded = { headers: { 'x-forwarded-host': 'share.example' } };
  const shared = await api.request(share, forwarded);
  expect(shared.status).toBe(200);
  const board = await shared.json();
  expect(board).toHaveProperty('project.agents', []);
  expect(board).not.toHaveProperty('orchestrator');
  expect(board).not.toHaveProperty('project.crew');
  const stream = await api.request(share + '/stream', forwarded);
  expect(stream.headers.get('content-type')).toContain('text/event-stream');
  await stream.body?.cancel();
  expect((await api.request('/p/missing/stream', forwarded)).status).toBe(404);
});

test('Desk and Inbox register identical item handlers and local-only guards', () => {
  const routes = (prefix: string) => api.routes.filter(route => route.path.startsWith(prefix + '/'))
    .map(route => ({ method: route.method, path: route.path.slice(prefix.length), handler: route.handler }));
  const legacy = routes('/inbox');
  expect(legacy.length).toBeGreaterThan(0);
  // DAR-504: the send routes live on /desk/slack only, never on the /inbox alias; DAR-546: so does /desk/slack-file
  const desk = routes('/desk');
  const deskOnly = (path: string) => path.startsWith('/slack/') || path.startsWith('/slack-file/');
  expect(desk.filter(route => deskOnly(route.path)).map(route => route.method + ' ' + route.path).sort())
    .toEqual(['ALL /slack-file/*', 'ALL /slack/*', 'DELETE /slack/reaction', 'GET /slack-file/:itemId/:fileId', 'POST /slack/reaction', 'POST /slack/reply', 'POST /slack/upload']);
  expect(desk.filter(route => !deskOnly(route.path))).toEqual(legacy);
  expect(legacy.some(route => deskOnly(route.path))).toBe(false);
});
