import useSWR from 'swr';
import { fetcher } from '../api/fetcher';
import type { InboxPayload } from '../api/types';

export const INBOX_KEY = '/inbox/items?view=panel';
export const useInbox = () => useSWR<InboxPayload>(INBOX_KEY, fetcher, { refreshInterval: 20_000, keepPreviousData: true });
