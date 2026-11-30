import { useMemo } from 'react';
import type { CtxThread, InboxItem, Orchestrator, Task, TaskStatus } from '../../lib/api/types';
import { OPEN_STATUSES } from '../../lib/format/labels';
import { perDay } from '../../lib/format/time';

export const ACTIVITY_DAYS = 14;

export type ConsoleRow = {
  o: Orchestrator;
  open: Task[];
  byStatus: Record<TaskStatus, number>;
  needsYou: number;
  reviews: number;
  context: CtxThread | undefined;
  activity: number[];
  lastActivity: string | undefined;
};

type Input = { orchestrators?: Orchestrator[]; open?: Task[]; recent?: Task[]; items?: InboxItem[]; threads?: CtxThread[] };

const order = (s: TaskStatus) => OPEN_STATUSES.indexOf(s);

export function useConsoleRows({ orchestrators, open, recent, items, threads }: Input) {
  return useMemo(() => {
    const rows: ConsoleRow[] = (orchestrators ?? []).filter(o => !o.archivedAt).map(o => {
      const mine = (open ?? []).filter(t => t.projectId === o._id && t.type !== 'review').toSorted((a, b) => order(a.status) - order(b.status));
      const byStatus = Object.fromEntries(OPEN_STATUSES.map(s => [s, 0])) as Record<TaskStatus, number>;
      for (const t of mine) byStatus[t.status] = (byStatus[t.status] ?? 0) + 1;
      const touched = (recent ?? []).filter(t => t.projectId === o._id).map(t => t.updatedAt);
      const context = (threads ?? []).filter(t => t.project === o.prefix).toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
      return {
        o,
        open: mine,
        byStatus,
        reviews: (open ?? []).filter(t => t.projectId === o._id && t.type === 'review').length,
        needsYou: (items ?? []).filter(i => i.state === 'needs_you' && i.project === o.prefix).length,
        context,
        activity: perDay(touched, ACTIVITY_DAYS),
        lastActivity: touched.toSorted().at(-1),
      };
    });
    const active = rows.filter(r => r.open.length || r.needsYou).toSorted((a, b) =>
      b.needsYou - a.needsYou || b.open.length - a.open.length || (b.lastActivity ?? '').localeCompare(a.lastActivity ?? ''));
    const idle = rows.filter(r => !r.open.length && !r.needsYou).toSorted((a, b) => (b.lastActivity ?? '').localeCompare(a.lastActivity ?? ''));
    return { active, idle };
  }, [orchestrators, open, recent, items, threads]);
}
