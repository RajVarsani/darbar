import { InboxItems, Projects, Tasks } from '@darbar/core';
import type { Project, Task } from '@darbar/core';
import { onT3Sweep, sendToOrchestrator, sendToThread } from './t3';

// DAR-483: agent asks. A task carries at most one ask; an open ask is a row in the Desk feed.
const CLOSED = ['done', 'cancelled'];
export const askIsOpen = (t: Pick<Task, 'ask'>) => !!t.ask && !t.ask.answeredAt;
const epoch = (d: Date | string) => (new Date(d).getTime() / 1000).toFixed(6);

export function askRow(t: Task, p: Pick<Project, 'prefix' | 'name'>, itemId: string | null) {
  const ask = t.ask!;
  return {
    kind: 'ask' as const, id: `ask:${t.shortId}`, taskRef: t.shortId, itemId,
    orchestrator: p.prefix, orchestratorName: p.name,
    taskTitle: t.title, taskStatus: t.status, text: ask.text, options: ask.options ?? [],
    askedAt: ask.askedAt, lastActivityTs: epoch(ask.askedAt), now: t.now ?? null, t3Link: t.t3Link ?? null,
    turn: 'you' as const, needsYou: true,
  };
}

/** open asks on open tasks, newest first; optionally one orchestrator's */
export async function listOpenAsks(prefix: string | null = null) {
  const projects = await Projects.find({ archivedAt: null, ...(prefix ? { prefix } : {}) }, { projection: { prefix: 1, name: 1 } }).toArray();
  const byId = new Map(projects.map(p => [p._id!.toHexString(), p]));
  const tasks = await Tasks.find({
    projectId: { $in: projects.map(p => p._id!) }, status: { $nin: CLOSED as never },
    'ask.askedAt': { $exists: true }, 'ask.answeredAt': null,
  } as never).sort({ updatedAt: -1 }).toArray();
  const items = await InboxItems.find({ taskRef: { $in: tasks.map(t => t.shortId) }, mergedInto: { $exists: false } },
    { projection: { taskRef: 1 } }).toArray();
  const itemOf = new Map(items.map(i => [i.taskRef!, i._id]));
  return tasks.filter(askIsOpen).map(t => askRow(t, byId.get(t.projectId.toHexString())!, itemOf.get(t.shortId) ?? null))
    .sort((a, b) => Number(b.lastActivityTs) - Number(a.lastActivityTs));
}

// notes ride on shared boards, so this line never carries the answer; that stays in task.ask.answer
export const answerNote = (at: Date) => `[Raj answered the ask ${at.toISOString().slice(0, 16).replace('T', ' ')}Z]`;

function answerMessage(t: Task) {
  const ask = t.ask!;
  return `Raj answered your ask on ${t.shortId}.\nQuestion: ${ask.text}\nAnswer: ${ask.answer}\n`;
}

const inFlight = new Set<string>();
/** Send the stored answer into the asking T3 thread, else the orchestrator's. Safe to call twice. */
export async function deliverAnswer(t: Task): Promise<{ delivered: boolean; error?: string }> {
  const ask = t.ask;
  if (!ask?.answeredAt || ask.deliveredAt) return { delivered: !!ask?.deliveredAt };
  if (inFlight.has(t.shortId)) return { delivered: false, error: 'delivery already in progress' };
  inFlight.add(t.shortId);
  try {
    const message = answerMessage(t);
    try {
      if (!ask.t3ThreadId) throw new Error('no asking thread');
      await sendToThread(ask.t3ThreadId, message);
    } catch {
      await sendToOrchestrator(t.projectId, message);
    }
    await Tasks.updateOne({ _id: t._id, 'ask.answeredAt': ask.answeredAt }, { $set: { 'ask.deliveredAt': new Date(), 'ask.deliveryError': null } });
    return { delivered: true };
  } catch (e) {
    const error = (e as Error).message.slice(0, 300);
    await Tasks.updateOne({ _id: t._id, 'ask.answeredAt': ask.answeredAt }, { $set: { 'ask.deliveryError': error }, $inc: { 'ask.deliveryAttempts': 1 } });
    return { delivered: false, error };
  } finally {
    inFlight.delete(t.shortId);
  }
}

export const ANSWER_RETRY_MAX = 10;
const SWEEP_BATCH = 20;
/** newest answers first, and a row that failed ANSWER_RETRY_MAX times drops out so it cannot crowd out newer ones */
export async function retryUndeliveredAnswers() {
  const stuck = await Tasks.find({
    'ask.answeredAt': { $ne: null }, 'ask.deliveredAt': null,
    $or: [{ 'ask.deliveryAttempts': { $exists: false } }, { 'ask.deliveryAttempts': { $lt: ANSWER_RETRY_MAX } }],
  } as never).sort({ 'ask.answeredAt': -1 } as never).limit(SWEEP_BATCH).toArray();
  for (const t of stuck) await deliverAnswer(t);
}

// a T3 that was down when Raj answered gets the answer on a later sweep
onT3Sweep(retryUndeliveredAnswers);
