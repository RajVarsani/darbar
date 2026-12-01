import { patch } from '../../../lib/api/fetcher';
import type { Task, TaskStatus } from '../../../lib/api/types';

export const setTaskStatus = (t: Task, status: TaskStatus) => patch<Task>(`/tasks/${encodeURIComponent(t.shortId)}`, { status });
