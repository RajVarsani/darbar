// DAR-551: an item handoff reaches the orchestrator's T3 thread once, retries on failure, never double-sends.
// The t3 sender is stubbed: no real thread send ever happens here.
import { afterAll, afterEach, beforeEach, expect, test } from 'bun:test';
import { config, InboxItems, Tasks } from '@darbar/core';
import { project, req, reset, teardown } from './test-harness';
import { __handoffTest, HANDOFF_RETRY_MAX, retryUndeliveredHandoffs } from './handoff-delivery';

afterAll(teardown);
let sent: { projectId: string; message: string }[] = [];
let failWith: string | null = null;
const t3Was = config.t3Enabled;
beforeEach(async () => {
  await reset();
  sent = []; failWith = null;
  (config as { t3Enabled: boolean }).t3Enabled = true;
  __handoffTest.setSender(async (projectId, message) => {
    if (failWith) throw new Error(failWith);
    sent.push({ projectId: projectId.toHexString(), message });
  });
  __handoffTest.setBackoff(0);
});
afterEach(async () => {
  await __handoffTest.idle();
  __handoffTest.setSender(null);
  __handoffTest.setBackoff(null);
  (config as { t3Enabled: boolean }).t3Enabled = t3Was;
});

let n = 0;
async function item() {
  const id = (++n).toString(16).padStart(32, 'c');
  await InboxItems.insertOne({ _id: id, title: 'User picker PRs', summary: 'Linus asked for a review', state: 'needs_routing', why: 'w',
    project: null, taskRef: null, sources: [], lastActivityTs: '1796040000.000000', closedAt: null, closedBy: null } as never);
  return id;
}
async function handoff(prefix: string) {
  const id = await item();
  const r = await req<{ taskRef: string }>('POST', `/desk/items/${id}/send`, { project: prefix });
  expect(r.status).toBe(200);
  await __handoffTest.idle();
  return { id, ref: r.body.taskRef };
}
const handoffOf = async (ref: string) => (await Tasks.findOne({ shortId: ref }))!.handoff!;

test('a handoff delivers once to the orchestrator thread with the item id and how to read the evidence', async () => {
  const p = await project();
  const { id, ref } = await handoff(p.prefix);
  expect(sent).toHaveLength(1);
  expect(sent[0]!.projectId).toBe(p._id);
  const m = sent[0]!.message;
  expect(m).toContain(ref);
  expect(m).toContain(id);
  expect(m).toContain(`/api/desk/items/${id}`);
  expect(m).toContain('get_item');
  expect(m).toContain('drafts only');
  expect(m).not.toContain('Linus'); // the item's stakeholder text stays behind the local Desk API
  expect(await handoffOf(ref)).toMatchObject({ deliveryError: null });
  expect((await handoffOf(ref)).deliveredAt).toBeInstanceOf(Date);

  // a repeat send is idempotent and a sweep finds nothing left to send
  expect((await req('POST', `/desk/items/${id}/send`, { project: p.prefix })).body).toMatchObject({ taskRef: ref, idempotent: true });
  await retryUndeliveredHandoffs();
  await __handoffTest.idle();
  expect(sent).toHaveLength(1);
});

test('a failed delivery is recorded and retried by the sweep, then never sent again', async () => {
  const p = await project();
  failWith = 'thread send: exit 1 T3 down';
  const { ref } = await handoff(p.prefix);
  expect(sent).toHaveLength(0);
  expect(await handoffOf(ref)).toMatchObject({ deliveredAt: null, deliveryError: 'thread send: exit 1 T3 down', deliveryAttempts: 1 });

  failWith = null;
  await retryUndeliveredHandoffs();
  expect(sent).toHaveLength(1);
  expect(await handoffOf(ref)).toMatchObject({ deliveryError: null, deliveryAttempts: 1 });
  await retryUndeliveredHandoffs();
  expect(sent).toHaveLength(1);
});

test('concurrent deliveries of one task send once', async () => {
  const p = await project();
  failWith = 'down';
  const { ref } = await handoff(p.prefix);
  failWith = null;
  await Promise.all([retryUndeliveredHandoffs(), retryUndeliveredHandoffs(), retryUndeliveredHandoffs()]);
  expect(sent).toHaveLength(1);
  expect((await handoffOf(ref)).deliveredAt).toBeInstanceOf(Date);
});

test('the sweep skips closed tasks, stops at the retry cap, and sends nothing while T3 is off', async () => {
  const p = await project();
  failWith = 'down';
  const closed = await handoff(p.prefix);
  const capped = await handoff(p.prefix);
  const off = await handoff(p.prefix);
  failWith = null;
  await req('PATCH', `/tasks/${closed.ref}`, { status: 'cancelled' });
  await Tasks.updateOne({ shortId: capped.ref }, { $set: { 'handoff.deliveryAttempts': HANDOFF_RETRY_MAX } });

  (config as { t3Enabled: boolean }).t3Enabled = false;
  await retryUndeliveredHandoffs();
  expect(sent).toHaveLength(0);
  expect((await handoffOf(off.ref)).deliveryAttempts).toBe(1); // a kill switch is not a failed attempt

  (config as { t3Enabled: boolean }).t3Enabled = true;
  await retryUndeliveredHandoffs();
  expect(sent.map(s => s.message.split('\n')[0])).toEqual([expect.stringContaining(off.ref)]);
  expect((await handoffOf(closed.ref)).deliveredAt).toBeNull();
  expect((await handoffOf(capped.ref)).deliveredAt).toBeNull();
});

test('delivery state is server-owned and never on a shared board', async () => {
  const p = await project();
  const { ref } = await handoff(p.prefix);
  expect((await req('PATCH', `/tasks/${ref}`, { handoff: { deliveredAt: null } })).status).toBe(400);
  const board = await req<{ tasks: Record<string, unknown>[] }>('GET', `/p/${p.capId}`);
  expect(board.status).toBe(200);
  expect(board.body.tasks.some(t => t.shortId === ref)).toBe(true);
  expect(board.body.tasks.every(t => !('handoff' in t))).toBe(true);
});
