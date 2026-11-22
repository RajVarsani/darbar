// DAR-423: the console's manual project order (PUT /projects/order, rank-sorted GET /projects).
import { afterAll, beforeEach, expect, test } from 'bun:test';
import { api, project, req, reset, teardown } from './test-harness';

afterAll(teardown);
beforeEach(reset);

const prefixesOf = async (q = '') => (await req<{ prefix: string }[]>('GET', `/projects${q}`)).body.map((p) => p.prefix);

test('order write reads back through GET /projects and the PUT response', async () => {
  const a = await project(), b = await project(), c = await project();
  expect(await prefixesOf()).toEqual([c.prefix, b.prefix, a.prefix]); // unranked: newest first
  const r = await req<string[]>('PUT', '/projects/order', { prefixes: [b.prefix, a.prefix, c.prefix] });
  expect(r.status).toBe(200);
  expect(r.body).toEqual([b.prefix, a.prefix, c.prefix]);
  expect(await prefixesOf()).toEqual([b.prefix, a.prefix, c.prefix]);
});

test('a ranked project sorts ahead of unranked ones', async () => {
  const a = await project(), b = await project(), c = await project();
  await req('PUT', '/projects/order', { prefixes: [a.prefix] });
  expect(await prefixesOf()).toEqual([a.prefix, c.prefix, b.prefix]);
});

test('bad bodies and unknown prefixes are 400 and write nothing', async () => {
  const a = await project(), b = await project();
  for (const body of [undefined, {}, { prefixes: 'x' }, { prefixes: [1] }, { prefixes: [a.prefix, a.prefix] }, { prefixes: [a.prefix, 'NOPE'] }, [a.prefix]]) {
    const r = await req('PUT', '/projects/order', body);
    expect(r.status).toBe(400);
  }
  expect(await prefixesOf()).toEqual([b.prefix, a.prefix]);
});

test('an archived prefix is refused and a forwarded request is 403', async () => {
  const a = await project(), b = await project();
  await req('PATCH', `/projects/${b.prefix}`, { archived: true });
  expect((await req('PUT', '/projects/order', { prefixes: [a.prefix, b.prefix] })).status).toBe(400);
  const r = await api.request('/projects/order', {
    method: 'PUT', headers: { 'content-type': 'application/json', 'x-forwarded-host': 'x.example' },
    body: JSON.stringify({ prefixes: [a.prefix] }),
  });
  expect(r.status).toBe(403);
});
