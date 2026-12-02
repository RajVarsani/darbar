import { InboxItems, ObjectId, Projects, Tasks, nextShortId } from '@darbar/core';
import type { InboxItemDoc, Task, TaskType } from '@darbar/core';
import { newHandoff } from './handoff-delivery';
import { finishInboxMoves, findInboxItem, itemKey, taskStateForItem, writeInbox } from './inbox-items';

const active = { mergedInto: { $exists: false } } as const;
type TaskCreated = (task: Task) => Promise<void>;
let onTaskCreated: TaskCreated = async () => {};
export function configureItemHandoff(created: TaskCreated) {
  onTaskCreated = created;
}

function taskType(text: string): TaskType {
  if (/\bregression\b/i.test(text)) return 'regression';
  if (/\b(bug|broken|crash(?:es|ed)?|regressed|error|fails?|fix)\b/i.test(text)) return 'bug';
  if (/\b(add|build|feature|implement|introduce)\b/i.test(text)) return 'feature';
  return 'chore';
}

export function inboxTaskCopy(type: TaskType, itemId: string) {
  const title = { bug: 'Inbox bug report', regression: 'Inbox regression report', feature: 'Inbox feature request' };
  return {
    title: title[type as keyof typeof title] ?? 'Inbox follow-up',
    description: `Inbox item ${itemId}. Use the local get_item tool to read the source evidence.`,
  };
}

type HandoffNote = NonNullable<InboxItemDoc['handoffNote']>;

// Call while holding the inbox write queue so a retry can recover a task inserted before its item was linked.
export async function handoffItem(id: string, prefix: string, note?: HandoffNote, manual = false) {
  const item = await findInboxItem(id);
  if (!item) return { status: 404 as const, error: 'Item not found' };
  id = item._id;
  if (item.taskRef) {
    if (item.project !== prefix) return { status: 409 as const, error: `Already linked to ${item.taskRef}` };
    return { status: 200 as const, taskRef: item.taskRef, idempotent: true };
  }
  if (item.state === 'done') return { status: 409 as const, error: 'Reopen this item before sending it' };

  const project = await Projects.findOne({ prefix, archivedAt: null });
  if (!project) return { status: 404 as const, error: 'Orchestrator not found' };
  const taskId = new ObjectId(itemKey('inbox-task', id).slice(0, 24));
  let task: Task | null = await Tasks.findOne({ _id: taskId });
  let newlyCreated = false;
  if (!task) {
    const type = taskType([item.title, item.summary].join(' '));
    const doc: Task = {
      _id: taskId, projectId: project._id!, shortId: await nextShortId(project._id!, 'task'),
      parentTaskId: null, ...inboxTaskCopy(type, id),
      status: 'todo', type,
      lane: null, lanes: null, assignee: null, assigneeType: 'agent', origin: `inbox-item:${id}`,
      commits: [], blocker: null, notes: '', dispatchedAt: null, handoff: newHandoff(), createdAt: new Date(), updatedAt: new Date(),
    };
    const inserted = await Tasks.updateOne({ _id: taskId }, { $setOnInsert: doc }, { upsert: true });
    task = inserted.upsertedCount ? doc : await Tasks.findOne({ _id: taskId });
    newlyCreated = inserted.upsertedCount > 0;
  }
  if (!task || !task.projectId.equals(project._id)) return { status: 409 as const, error: 'This item already has a handoff to another orchestrator' };
  await InboxItems.updateOne({ _id: id, ...active, taskRef: null }, {
    $set: { project: prefix, taskRef: task.shortId, ...taskStateForItem(task), ...(manual ? { manualRouting: true } : {}), ...(note ? { handoffNote: note } : {}) },
    $unset: { undo: '' },
  });
  if (newlyCreated) await onTaskCreated(task);
  return { status: 200 as const, taskRef: task.shortId, idempotent: !newlyCreated };
}

export function sendItemToOrchestrator(id: string, prefix: string, note?: HandoffNote) {
  return writeInbox(async () => {
    await finishInboxMoves();
    return handoffItem(id, prefix, note, true);
  });
}

export async function syncLinkedItems(taskRef: string) {
  await writeInbox(async () => {
    await finishInboxMoves();
    const filter = {
      ...active, taskRef,
      closedBy: { $ne: 'owner' as const },
      state: { $ne: 'waiting' as const },
      'replyDraft.outcome': { $ne: 'needs_clarification' as const },
    };
    if (!await InboxItems.findOne(filter, { projection: { _id: 1 } })) return;
    const task = await Tasks.findOne({ shortId: taskRef });
    if (task) await InboxItems.updateMany(filter, { $set: taskStateForItem(task) });
  });
}
