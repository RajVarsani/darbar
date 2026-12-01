import { afterAll, afterEach, beforeEach, expect, setSystemTime, test } from 'bun:test';
import { config } from '@darbar/core';
import { project, req, reset, teardown } from './test-harness';
import * as system from './system';

// DAR-522: one zrok edge hiccup must not show as an outage
const realFetch = globalThis.fetch;
const saved = { zrokName: config.zrokName };
let answers: (number | 'throw')[] = [];
let probes = 0;
type Strip = { services: { name: string; ok: boolean; detail: string }[] };
const tunnel = async () => (await req<Strip>('GET', '/system')).body.services.find(s => s.name === 'tunnel')!;
const at = (s: number) => setSystemTime(new Date(T0 + s * 1000));
const T0 = Date.parse('2026-12-01T12:00:00Z');

beforeEach(async () => {
  await reset();
  await project();
  (system as { __systemTest?: { reset(): void } }).__systemTest?.reset(); // the probe state is module-level
  Object.assign(config, { zrokName: 'synthetic' });
  answers = [];
  probes = 0;
  at(0);
  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    if (!String(input).includes('shares.zrok.io')) return realFetch(input as string, init);
    probes++;
    const a = answers.shift() ?? 200;
    if (a === 'throw') throw new Error('socket hang up');
    return new Response('', { status: a });
  }) as typeof fetch;
});
afterEach(() => { globalThis.fetch = realFetch; setSystemTime(); Object.assign(config, saved); });
afterAll(teardown);

test('a single failed probe is not an outage: the tunnel stays up while it is re-probed, and recovers', async () => {
  answers = [503, 200];
  const first = await tunnel();
  expect(first.ok).toBe(true);
  expect(first.detail).toContain('503');
  expect(probes).toBe(1);
  at(5);
  expect((await tunnel()).ok).toBe(true);
  expect(probes).toBe(1);
  at(12);
  const second = await tunnel();
  expect(second).toMatchObject({ ok: true, detail: 'public url answers' });
  expect(probes).toBe(2);
  at(80);
  answers = [200];
  expect((await tunnel()).ok).toBe(true);
});

test('two failed probes in a row mark it down and keep the last error', async () => {
  answers = [503, 502];
  expect((await tunnel()).ok).toBe(true);
  at(12);
  const down = await tunnel();
  expect(down).toMatchObject({ ok: false, detail: 'public url answered 502' });
  expect(probes).toBe(2);
  at(20);
  expect((await tunnel()).ok).toBe(false);
  expect(probes).toBe(2);
  at(75);
  answers = [200];
  expect(await tunnel()).toMatchObject({ ok: true, detail: 'public url answers' });
});

test('a thrown fetch counts like a bad status; a good probe in between resets the count', async () => {
  answers = ['throw', 200, 503, 'throw'];
  expect((await tunnel()).ok).toBe(true);
  at(12);
  expect((await tunnel()).ok).toBe(true);
  at(75);
  expect((await tunnel()).ok).toBe(true);
  at(87);
  expect(await tunnel()).toMatchObject({ ok: false, detail: expect.stringContaining('socket hang up') });
});

test('a missing ZROK_NAME is down at once: not a hiccup, nothing to re-probe', async () => {
  config.zrokName = '';
  expect(await tunnel()).toMatchObject({ ok: false, detail: 'ZROK_NAME not set' });
  expect(probes).toBe(0);
});
