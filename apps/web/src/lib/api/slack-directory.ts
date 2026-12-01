import useSWR from 'swr';
import { fetcher } from './fetcher';

// DAR-519: Slack directory for the composer's pickers (local-only). Until the route answers, pickers use
// what the inbox already knows (item users, names, channels) and the standard emoji set.
export const DIRECTORY_PATH = '/desk/slack/directory';

export interface DirUser { id: string; name: string; handle?: string | null; realName?: string | null; avatarUrl?: string | null }
export interface DirGroup { id: string; handle: string; name: string; memberCount?: number | null }
export interface DirChannel { id: string; name: string; isPrivate?: boolean }
export interface DirEmoji { name: string; url: string | null; aliasOf?: string | null }
export interface SlackDirectory { users?: DirUser[]; groups?: DirGroup[]; channels?: DirChannel[]; emoji?: DirEmoji[] }

export function useSlackDirectory() {
  const { data, error } = useSWR<SlackDirectory>(DIRECTORY_PATH, fetcher, { revalidateOnFocus: false, shouldRetryOnError: false, dedupingInterval: 15 * 60_000 });
  return { directory: error ? null : data ?? null, live: !!data && !error };
}
