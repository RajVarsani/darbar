import { useMemo } from 'react';
import type { Orchestrator, Task } from '../api/types';
import { useOpenTasks, useOrchestrators } from '../queries/use-orchestrators';

export const askOpen = (t: Task) => !!t.ask && !t.ask.answeredAt;

export type AgentLine = { o: Orchestrator; now: string | null; nowAt: string | null; asks: number; open: number };

// one line per live orchestrator: the newest `now` an agent wrote on an open task, and its open asks
export function useAgentLines() {
  const { data: orchestrators } = useOrchestrators();
  const { data: open } = useOpenTasks();
  return useMemo(() => {
    const lines: AgentLine[] = (orchestrators ?? []).filter(o => !o.archivedAt).map(o => {
      const mine = (open?.tasks ?? []).filter(t => t.projectId === o._id);
      const latest = mine.filter(t => t.now?.text).toSorted((a, b) => b.now!.at.localeCompare(a.now!.at))[0];
      return { o, now: latest?.now?.text ?? null, nowAt: latest?.now?.at ?? null, asks: mine.filter(askOpen).length, open: mine.filter(t => t.type !== 'review').length };
    });
    return lines.toSorted((a, b) => b.asks - a.asks || (b.nowAt ?? '').localeCompare(a.nowAt ?? '') || b.open - a.open || a.o.prefix.localeCompare(b.o.prefix));
  }, [orchestrators, open]);
}
