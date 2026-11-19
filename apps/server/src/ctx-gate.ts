// DAR-419. The gate a handoff run calls as its LAST step. It returns only after the context watcher
// has queued the fresh-context resume ahead of the user's runs, so the resume is already in line
// when the handoff run ends. No call, no resume, no clear.
import { Hono } from 'hono';
import { CtxWatch, CtxWatchEnrollments, config, ctxwatchAllowsThread } from '@darbar/core';

export const ctxGate = new Hono();

ctxGate.post('/enroll', async (c) => {
  if (c.req.header('x-forwarded-host') || c.req.header('origin')) return c.json({ error: 'enrollment is local only' }, 403);
  if (c.req.header('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json') {
    return c.json({ error: 'application/json is required' }, 415);
  }
  const body = (await c.req.json().catch(() => null)) as { threadId?: unknown } | null;
  const threadId = typeof body?.threadId === 'string' ? body.threadId.trim() : '';
  if (!/^[A-Za-z0-9][A-Za-z0-9:._-]{0,199}$/.test(threadId) || threadId.startsWith('thread:')) {
    return c.json({ error: 'a valid top-level T3 threadId is required' }, 400);
  }
  await CtxWatchEnrollments.updateOne({ _id: threadId }, { $setOnInsert: { enrolledAt: new Date() } }, { upsert: true });
  return c.json({ ok: true, threadId });
});

ctxGate.post('/handoff-done', async (c) => {
  const b = (await c.req.json().catch(() => null)) as { threadId?: unknown } | null;
  const threadId = b && typeof b.threadId === 'string' ? b.threadId.trim() : '';
  if (!threadId) return c.json({ error: 'threadId (string) is required' }, 400);
  if (!ctxwatchAllowsThread(threadId) || !(await CtxWatchEnrollments.findOne({ _id: threadId }))) {
    return c.json({ error: 'context watching is not enabled for this thread' }, 409);
  }
  const armed = await CtxWatch.updateOne({ threadId, optOut: { $ne: true }, phase: { $in: ['handoff_pending', 'handoff_sent'] } }, { $set: { gateAt: new Date() } });
  if (!armed.matchedCount) return c.json({ error: 'no handoff is pending for this thread' }, 409);
  const until = Date.now() + config.ctxwatchGateWaitMs;
  while (Date.now() < until) {
    const st = await CtxWatch.findOne({ threadId });
    if (st?.phase === 'resume_sent') return c.json({ ok: true, resumeRunId: st.resumeRunId });
    if (!st || (st.phase !== 'handoff_pending' && st.phase !== 'handoff_sent' && st.phase !== 'resume_pending')) return c.json({ error: st?.lastError ?? 'the watcher declined to queue the resume' }, 409);
    await Bun.sleep(250);
  }
  return c.json({ error: 'the watcher did not queue the resume in time (is ctxwatch running?)' }, 504);
});
