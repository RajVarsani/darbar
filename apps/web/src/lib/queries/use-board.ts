import { useEffect } from 'react';
import useSWR from 'swr';
import { fetcher } from '../api/fetcher';
import type { BoardPayload } from '../api/types';

export function useBoard(capId: string | undefined) {
  const key = capId ? `/p/${encodeURIComponent(capId)}` : null;
  const swr = useSWR<BoardPayload>(key, fetcher, { keepPreviousData: true });
  const { mutate } = swr;
  useEffect(() => {
    if (!capId) return;
    const stream = new EventSource(`/api/p/${encodeURIComponent(capId)}/stream`);
    let timer: ReturnType<typeof setTimeout> | undefined;
    stream.onmessage = () => {
      clearTimeout(timer);
      timer = setTimeout(() => { void mutate(); }, 250);
    };
    return () => { clearTimeout(timer); stream.close(); };
  }, [capId]); // eslint-disable-line react-hooks/exhaustive-deps -- mutate is stable per key
  return swr;
}
