import useSWR from 'swr';
import { fetcher } from '../api/fetcher';
import type { Orchestrator, SystemPayload, TaskPage } from '../api/types';

export const useOrchestrators = () => useSWR<Orchestrator[]>('/orchestrators', fetcher, { refreshInterval: 30_000 });
export const useSystem = () => useSWR<SystemPayload>('/system', fetcher, { refreshInterval: 15_000 });
export const useOpenTasks = () => useSWR<TaskPage>('/tasks?open=true&limit=1000', fetcher, { refreshInterval: 30_000 });
// newest 400 rows across every orchestrator: enough for a 14-day activity window
export const useRecentTasks = () => useSWR<TaskPage>('/tasks?limit=400', fetcher, { refreshInterval: 60_000 });
