import { useMemo } from 'react';
import type { BoardPayload, Feedback, Task } from '../../../lib/api/types';
import { CLOSED } from '../../../lib/format/labels';

const OPEN_FB = new Set(['pending', 'triaged', 'accepted', 'in_progress', 'needs_clarification']);
export const isOpenFeedback = (f: Feedback) => OPEN_FB.has(f.status);

export type BoardModel = ReturnType<typeof useBoardModel>;

export function useBoardModel(board: BoardPayload | undefined) {
  return useMemo(() => {
    const tasks = board?.tasks ?? [];
    const byId = new Map(tasks.map(t => [t._id, t]));
    const byRef = new Map(tasks.map(t => [t.shortId, t]));
    const children = new Map<string, Task[]>();
    for (const t of tasks) {
      if (!t.parentTaskId) continue;
      const list = children.get(t.parentTaskId) ?? [];
      list.push(t);
      children.set(t.parentTaskId, list);
    }
    const feedbackByTask = new Map<string, Feedback[]>();
    for (const f of board?.feedback ?? []) {
      if (!f.taskShortId) continue;
      const list = feedbackByTask.get(f.taskShortId) ?? [];
      list.push(f);
      feedbackByTask.set(f.taskShortId, list);
    }
    const work = tasks.filter(t => t.type !== 'review');
    const lanes = board?.project.pipeline?.reviews ?? [];
    return {
      tasks,
      work,
      byId,
      byRef,
      reviewsOf: (t: Task) => (children.get(t._id) ?? []).filter(c => c.type === 'review'),
      subtasksOf: (t: Task) => (children.get(t._id) ?? []).filter(c => c.type !== 'review'),
      feedbackOf: (t: Task) => feedbackByTask.get(t.shortId) ?? [],
      lanes: lanes.map(l => ({ ...l, open: tasks.filter(t => t.type === 'review' && t.lane === l.lane && !CLOSED.has(t.status)).length })),
      openWork: work.filter(t => !CLOSED.has(t.status) && t.status !== 'backlog').length,
      openFeedback: (board?.feedback ?? []).filter(isOpenFeedback).length,
    };
  }, [board]);
}
