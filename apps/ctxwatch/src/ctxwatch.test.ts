import { expect, test } from 'bun:test';
import { bucketOf, checkQueue, labelFor, stripPrefix, titleFor } from './pure';
import { sweep, watchedSet } from './sweep';

const q = (id: string, text = id) => ({ queuedRunId: id, text });
const started = (...ids: string[]) => (id: string) => ids.includes(id);

test('title prefix is replaced, never stacked, and only ours is stripped', () => {
  expect(titleFor('Fix 80% of bugs', 35)).toBe('35% · Fix 80% of bugs');
  expect(titleFor('35% · Fix 80% of bugs', 40)).toBe('40% · Fix 80% of bugs');
  expect(stripPrefix('5% · a')).toBe('a');
  expect(stripPrefix('5%a')).toBe('5%a');
  expect(bucketOf(72.9, 5)).toBe(70);
  expect(bucketOf(4.9, 5)).toBe(0);
});

test('queue check accepts one insert ahead of the user runs', () => {
  expect(checkQueue([q('u1'), q('u2')], [q('h'), q('u1'), q('u2')], 'h', started())).toBeNull();
  expect(checkQueue([q('u1'), q('u2')], [q('h'), q('u1'), q('u2'), q('u3')], 'h', started())).toBeNull(); // user queued more
  expect(checkQueue([q('u1'), q('u2')], [q('u2')], 'h', started('u1'))).toBeNull(); // u1 started, ours already ran
  expect(checkQueue([], [], 'h', started())).toBeNull();
});

test('queue check fails closed', () => {
  expect(checkQueue([q('u1'), q('u2')], [q('h'), q('u1')], 'h', started())).toMatch(/vanished/);
  expect(checkQueue([q('u1', 'a')], [q('h'), q('u1', 'b')], 'h', started())).toMatch(/text changed/);
  expect(checkQueue([q('u1'), q('u2')], [q('h'), q('u2'), q('u1')], 'h', started())).toMatch(/out of order/);
  expect(checkQueue([q('u1')], [q('u1'), q('h')], 'h', started())).toMatch(/behind/);
});

test('handoff state labels live inside our own prefix only', () => {
  expect(titleFor('Fix it', 70, 'handoff')).toBe('70% handoff · Fix it');
  expect(titleFor('70% safe · Fix it', 5)).toBe('5% · Fix it');
  expect(titleFor('80% no-handoff · safe · x', 80, 'safe')).toBe('80% safe · safe · x');
  expect(stripPrefix('5% handoff-ish · a')).toBe('5% handoff-ish · a');
  expect(labelFor({ phase: 'handoff_sent' }, null, true)).toBe('handoff');
  expect(labelFor({ phase: 'handoff_sent', gateAt: new Date() }, null, true)).toBe('safe');
  expect(labelFor({ phase: 'resume_sent' }, 'queued', true)).toBe('safe');
  expect(labelFor({ phase: 'resume_sent' }, 'running', true)).toBe('');
  expect(labelFor({ phase: 'idle', retryAfter: 'x' }, null, true)).toBe('no-handoff');
  expect(labelFor({ phase: 'idle' }, null, true)).toBe('');
});

test('no-handoff shows only while the thread is still at or over the threshold', () => {
  const st = { phase: 'idle', retryAfter: 'x' };
  expect(labelFor(st, null, true)).toBe('no-handoff');
  expect(labelFor(st, null, false)).toBe('');
  expect(titleFor('32% no-handoff · Nimbus', 30, labelFor(st, null, false))).toBe('30% · Nimbus');
});

// in-memory stand-in for the watcher's Mongo + T3: titles by thread, state docs with a stripped flag
function world(enrolled: string[], projects: { t3ThreadId?: string; archivedAt?: Date | null }[], titles: Record<string, string>, docs: string[]) {
  const stripped = new Set<string>(), visits: string[] = [], renames: string[] = [];
  const deps = {
    watched: async () => watchedSet(enrolled, projects),
    visit: async (id: string) => { visits.push(id); stripped.delete(id); return true; },
    unstripped: async () => docs.filter((d) => !stripped.has(d)),
    strip: async (id: string) => { renames.push(`${id}=${stripPrefix(titles[id]!)}`); stripped.add(id); },
  };
  return { deps, visits, renames };
}

test('an unwatched thread with a state doc is stripped once, not every tick', async () => {
  const w = world([], [], { a: '19% · Cosmos' }, ['a']);
  await sweep(w.deps);
  await sweep(w.deps);
  expect(w.renames).toEqual(['a=Cosmos']);
});

test('a project thread that is not enrolled is visited', async () => {
  const w = world(['e'], [{ t3ThreadId: 'p' }, {}], { e: 'x', p: 'y' }, ['e', 'p']);
  await sweep(w.deps);
  expect(w.visits.sort()).toEqual(['e', 'p']);
  expect(w.renames).toEqual([]);
});

test('an archived project thread is not visited and gets stripped', async () => {
  const w = world([], [{ t3ThreadId: 'old', archivedAt: new Date() }], { old: '8% · Done' }, ['old']);
  await sweep(w.deps);
  expect(w.visits).toEqual([]);
  expect(w.renames).toEqual(['old=Done']);
});
