// DAR-550: GET /orchestrators carries open counts per status for the sidebar bar, review children excluded.
import { afterAll, beforeEach, expect, test } from 'bun:test';
import { project, req, reset, task, teardown } from './test-harness';

afterAll(teardown);
beforeEach(reset);

type Row = { prefix: string; counts: { open?: Record<string, number> } };
const openOf = async (prefix: string) => (await req<Row[]>('GET', '/orchestrators')).body.find((p) => p.prefix === prefix)?.counts.open;

test('open counts split by status per orchestrator', async () => {
  const a = await project({ pipeline: { autoAdvance: true, reviews: [{ lane: 'code-review', manager: 'staff-engineer' }] } }), b = await project();
  for (const status of ['in_progress', 'in_progress', 'todo', 'blocked', 'backlog', 'done', 'cancelled']) await task(a.prefix, { status });
  const r = await task(a.prefix, { status: 'in_progress' });
  expect((await req('PATCH', `/tasks/${r.shortId}`, { status: 'in_review' })).status).toBe(200); // spawns a review child
  expect(await openOf(a.prefix)).toEqual({ in_progress: 2, in_review: 1, todo: 1, blocked: 1 });
  expect(await openOf(b.prefix)).toEqual({ in_progress: 0, in_review: 0, todo: 0, blocked: 0 });
});
