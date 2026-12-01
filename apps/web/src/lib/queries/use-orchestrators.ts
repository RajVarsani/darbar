import useSWR from 'swr';
import { fetcher } from '../api/fetcher';
import type { Orchestrator, SystemPayload, TaskPage } from '../api/types';

export const useOrchestrators = () => useSWR<Orchestrator[]>('/orchestrators', fetcher, { refreshInterval: 30_000 });
export const useSystem = () => useSWR<SystemPayload>('/system', fetcher, { refreshInterval: 15_000 });
// open tasks across every orchestrator, local route so DAR-483 `ask` and `now` come through
export const OPEN_TASKS_KEY = '/tasks?open=true&limit=1000';
export const useOpenTasks = () => useSWR<TaskPage>(OPEN_TASKS_KEY, fetcher, { refreshInterval: 20_000 });
