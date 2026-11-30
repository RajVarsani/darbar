import { afterAll, beforeEach, expect, test } from 'bun:test';
import { api, req, reset, teardown } from './test-harness';
import { trustedContext } from './api';
import { MemoryNodes } from '@darbar/core';
import { runInNewContext } from 'node:vm';
import { backfillMemoryTrust } from './memory-trust';

beforeEach(reset);
afterAll(teardown);

const remember = (name: string, text: string, source?: 'extracted', edges?: unknown[]) =>
  req<{ node: { trust: string; observations: { id: string; trust: string; text: string }[] }; edges: { _id: string; trust: string; confidence: number; source: unknown; sources: unknown[] }[] }>(
    'POST', '/memory/remember', { node: { name, type: 'decision' }, observations: [text], source, edges },
  );

test('memory review targets one observation and preserves verified context, edges and stable IDs', async () => {
  await remember('Dependency', 'Known dependency');
  const initial = await remember('Routing', 'Trusted routing rule', undefined, [{ to: 'Dependency', relation: 'OWNS' }]);
  const mixed = await remember('Routing', 'Extracted suggestion', 'extracted');
  const latest = await remember('Routing', 'Second extracted suggestion', 'extracted');
  const [verified, observed, other] = latest.body.node.observations;
  expect(latest.body.node.trust).toBe('verified');
  expect(verified).toMatchObject({ id: initial.body.node.observations[0]!.id, trust: 'verified' });
  expect(observed).toMatchObject({ id: mixed.body.node.observations[1]!.id, trust: 'observed' });
  expect(new Set([verified!.id, observed!.id, other!.id]).size).toBe(3);
  expect(await trustedContext({ limit: 10 })).toContain('Trusted routing rule');
  expect(await trustedContext({ limit: 10 })).not.toContain('Extracted suggestion');
  const index = async () => (await api.request('/memory/index')).text();
  expect(await index()).toContain('Trusted routing rule');
  expect(await index()).not.toContain('extracted suggestion');
  expect((await req('POST', '/memory/dismiss', { kind: 'observation', id: observed!.id })).status).toBe(200);
  expect((await req('POST', '/memory/verify', { kind: 'observation', id: other!.id })).status).toBe(200);
  expect((await req('POST', '/memory/dismiss', { kind: 'observation', id: verified!.id })).status).toBe(404);
  expect(await index()).toContain('Second extracted suggestion');
  expect(await trustedContext({ limit: 10 })).not.toContain('Extracted suggestion');
  expect((await req<{ edges: unknown[] }>('GET', '/memory/graph')).body.edges).toHaveLength(1);
});

test('observed edge evidence cannot change verified confidence or provenance', async () => {
  await remember('Dependency', 'Known dependency');
  await remember('Routing', 'Trusted rule', undefined, [{ to: 'Dependency', relation: 'OWNS', confidence: 0.4, source: { session: 'owner' } }]);
  const mixed = await remember('Routing', 'Extraction', 'extracted', [{ to: 'Dependency', relation: 'OWNS', confidence: 0.9, source: { session: 'slack' } }]);
  const [edge] = mixed.body.edges;
  expect(edge).toMatchObject({ trust: 'verified', confidence: 0.4, source: { session: 'owner' }, sources: [{ session: 'owner' }] });
  expect((await req('POST', '/memory/dismiss', { kind: 'edge', id: edge!._id })).status).toBe(200);
  expect((await req<{ edges: unknown[] }>('GET', '/memory/graph')).body.edges).toEqual([expect.objectContaining({ confidence: 0.4 })]);
});

test('memory mutations reject forwarded requests even with an empty header', async () => {
  for (const action of ['verify', 'dismiss']) {
    expect((await api.request('/memory/' + action, { method: 'POST', headers: { 'x-forwarded-host': '' } })).status).toBe(403);
  }
});


test('backfill gives old observations stable verified IDs and keeps duplicate facts', async () => {
  const at = new Date('2026-11-20T12:00:00Z');
  const legacy = [{ text: 'Legacy fact', at, source: 'notes' }, { text: 'Legacy fact', at, source: 'archive' }];
  const { insertedId } = await MemoryNodes.insertOne({
    name: 'Legacy', slug: 'legacy', type: 'decision', project: null, createdAt: at, updatedAt: at,
    trust: 'observed', observations: legacy as never,
  });
  await backfillMemoryTrust();
  const node = await MemoryNodes.findOne({ _id: insertedId });
  expect(node?.trust).toBe('verified');
  expect(node?.observations).toEqual(legacy.map(o => ({ ...o, id: expect.stringMatching(/^[a-f0-9]{24}$/), trust: 'verified' })));
  expect(new Set(node?.observations.map(o => o.id)).size).toBe(2);
  await backfillMemoryTrust();
  await remember('Legacy', 'An extracted fact', 'extracted');
  expect((await MemoryNodes.findOne({ _id: insertedId }))?.observations.slice(0, 2)).toEqual(node?.observations);
});

test('unverified writes do not move their node ahead of more recent verified facts', async () => {
  for (const [name, date] of [['Older', '2026-11-20T12:00:00Z'], ['Newer', '2026-11-21T12:00:00Z']]) {
    await remember(name!, name + ' verified fact');
    const at = new Date(date!);
    await MemoryNodes.updateOne({ name }, { $set: { updatedAt: at, 'observations.0.at': at } });
  }
  await remember('Older', 'Recent extraction', 'extracted');
  expect(await trustedContext({ limit: 1 })).toContain('Newer verified fact');
  const index = await (await api.request('/memory/index')).text();
  expect(index.indexOf('Newer verified fact')).toBeLessThan(index.indexOf('Older verified fact'));
  expect(index).not.toContain('Recent extraction');
});

test('the Memory drawer shows review controls only for observed facts', async () => {
  const board = await Bun.file(new URL('../web/board.html', import.meta.url)).text();
  const drawer = board.slice(board.indexOf('function renderMemDrawer('), board.indexOf('function setMemPressed('));
  const controls = board.match(/function memoryReviewButtons\([^]*?(?=async function )/)?.[0] ?? '';
  const output = { innerHTML: '' };
  runInNewContext(controls + drawer + 'renderMemDrawer(output, "", "")', {
    output,
    state: { memNode: { node: { name: 'Routing', observations: [
      { id: 'verified-id', trust: 'verified', text: 'Owner fact', at: new Date() },
      { id: 'observed-id', trust: 'observed', text: 'Extracted fact', at: new Date() },
    ] }, in: [], out: [] } },
    esc: String, memKindChip: () => '', memScopeChip: () => '',
  });
  expect(output.innerHTML).toContain('class="mobsrow observed"');
  expect(output.innerHTML).toContain('data-mem-review="verify" data-mem-fact="observed-id"');
  expect(output.innerHTML).toContain('data-mem-review="dismiss" data-mem-fact="observed-id"');
  expect(output.innerHTML).not.toContain('data-mem-fact="verified-id"');
});
