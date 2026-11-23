// DAR-425: GET /api/system shape and the local-only guard.
import { afterAll, beforeEach, expect, test } from 'bun:test';
import { api, req, reset, teardown } from './test-harness';

afterAll(teardown);
beforeEach(reset);

test('system status has the strip shape and always reports the server up', async () => {
  const r = await req<{ at: string; services: { name: string; ok: boolean; detail: string }[]; ctxwatch: { heartbeatAgeSec: number | null; threads: unknown[] } }>('GET', '/system');
  expect(r.status).toBe(200);
  expect(r.body.services.map((s) => s.name)).toEqual(['server', 'mongo', 'gabbar', 'ctxwatch', 'proxy', 'tunnel', 'watchdog', 'backup']);
  for (const s of r.body.services) expect(typeof s.ok === 'boolean' && typeof s.detail === 'string').toBe(true);
  expect(r.body.services[0]!.ok).toBe(true);
  expect(Array.isArray(r.body.ctxwatch.threads)).toBe(true);
  expect(Number.isNaN(Date.parse(r.body.at))).toBe(false);
}, 15000);

test('a forwarded request is 403', async () => {
  const r = await api.request('/system', { headers: { 'x-forwarded-host': 'x.example' } });
  expect(r.status).toBe(403);
});
