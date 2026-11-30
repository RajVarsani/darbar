import useSWR from 'swr';
import { fetcher } from '../../../lib/api/fetcher';
import type { MemoryList } from '../../../lib/api/types';

export type TrustFilter = 'all' | 'observed' | 'verified';

export function memoryKey(trust: TrustFilter, project: string | null, type: string) {
  const q = new URLSearchParams({ trust, limit: '200' });
  if (project) { q.set('project', project); q.set('scope', 'own'); }
  if (type) q.set('type', type);
  return `/memory/list?${q}`;
}

export const useMemoryList = (key: string) => useSWR<MemoryList>(key, fetcher, { keepPreviousData: true });
