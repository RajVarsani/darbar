import useSWR, { mutate } from 'swr';
import { api } from '../api/client';
import { fetcher } from '../api/fetcher';
import type { Orchestrator, SystemPayload, TaskPage } from '../api/types';

export const ORCHESTRATORS_KEY = '/orchestrators';
export const useOrchestrators = () => useSWR<Orchestrator[]>(ORCHESTRATORS_KEY, fetcher, { refreshInterval: 30_000 });
export const useSystem = () => useSWR<SystemPayload>('/system', fetcher, { refreshInterval: 15_000 });
// open tasks across every orchestrator, local route so DAR-483 `ask` and `now` come through
export const OPEN_TASKS_KEY = '/tasks?open=true&limit=1000';
export const useOpenTasks = () => useSWR<TaskPage>(OPEN_TASKS_KEY, fetcher, { refreshInterval: 20_000 });

// DAR-549: manual order through DAR-423's PUT /orchestrators/order (rank); optimistic, rolled back on failure
export const saveOrchestratorOrder = (prefixes: string[]) =>
  mutate<Orchestrator[]>(ORCHESTRATORS_KEY, async cur => { await api.put('/orchestrators/order', { prefixes }); return cur; }, {
    optimisticData: cur => (cur ?? []).map(o => (prefixes.includes(o.prefix) ? { ...o, rank: prefixes.indexOf(o.prefix) } : o)),
    rollbackOnError: true,
    populateCache: false,
    revalidate: true,
  });
