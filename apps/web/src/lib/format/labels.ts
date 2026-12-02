import type { ItemState, OpenCounts, TaskStatus } from '../api/types';

export const SECTION_LABEL: Record<ItemState, string> = {
  needs_you: 'Needs you',
  needs_routing: 'Needs routing',
  with_orchestrator: 'With orchestrators',
  waiting: 'Waiting on others',
  done: 'Done',
};
export const SECTIONS = Object.keys(SECTION_LABEL) as ItemState[];

export const STATUS_LABEL: Record<TaskStatus, string> = {
  backlog: 'Backlog',
  todo: 'Todo',
  in_progress: 'In progress',
  in_review: 'In review',
  qa: 'QA',
  blocked: 'Blocked',
  done: 'Done',
  cancelled: 'Cancelled',
};
export const OPEN_STATUSES: TaskStatus[] = ['todo', 'in_progress', 'in_review', 'qa', 'blocked'];
export const CLOSED = new Set<TaskStatus>(['done', 'cancelled']);
// the rail's open-ticket pips, in workflow order (DAR-550, DAR-554)
export const OPEN_BAR: (keyof OpenCounts)[] = ['todo', 'in_progress', 'in_review', 'blocked'];
