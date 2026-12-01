import { useMemo } from 'react';
import useSWR from 'swr';
import { fetcher } from './fetcher';

// DAR-519: GET /desk/slack-directory, the Slack lists for the composer's pickers (local-only, cached server side).
// Until it answers, pickers use what the inbox already knows and the standard emoji.
export const DIRECTORY_PATH = '/desk/slack-directory';

type List<T> = { items?: T[]; fetchedAt?: string | null; stale?: boolean; error?: string };
type Wire = {
  users?: List<{ id: string; name?: string; displayName?: string; realName?: string; avatarUrl?: string | null; isMe?: boolean }>;
  usergroups?: List<{ id: string; handle: string; name?: string; memberCount?: number | null }>;
  channels?: List<{ id: string; name: string; private?: boolean; isMember?: boolean }>;
  emoji?: List<{ name: string; url?: string | null; aliasOf?: string | null }>;
};

export interface DirUser { id: string; name: string; handle?: string | null; avatarUrl?: string | null }
export interface DirGroup { id: string; handle: string; name: string; memberCount?: number | null }
export interface DirChannel { id: string; name: string; isPrivate?: boolean }
export interface DirEmoji { name: string; url: string | null; aliasOf?: string | null }
export interface SlackDirectory { users: DirUser[]; groups: DirGroup[]; channels: DirChannel[]; emoji: DirEmoji[] }

const str = (v: unknown) => (typeof v === 'string' ? v : '');
const items = <T,>(l: List<T> | undefined) => (Array.isArray(l?.items) ? l!.items! : []);

function shape(w: Wire): SlackDirectory {
  return {
    users: items(w.users).filter(u => str(u.id)).map(u => ({ id: u.id, name: str(u.displayName) || str(u.realName) || str(u.name) || u.id, handle: str(u.name) || null, avatarUrl: u.avatarUrl ?? null })),
    groups: items(w.usergroups).filter(g => str(g.id) && str(g.handle)).map(g => ({ id: g.id, handle: g.handle, name: str(g.name), memberCount: g.memberCount ?? null })),
    channels: items(w.channels).filter(c => str(c.id) && str(c.name)).map(c => ({ id: c.id, name: c.name, isPrivate: !!c.private })),
    emoji: items(w.emoji).filter(e => str(e.name)).map(e => ({ name: e.name, url: e.url ?? null, aliasOf: e.aliasOf ?? null })),
  };
}

export function useSlackDirectory() {
  const { data, error } = useSWR<Wire>(DIRECTORY_PATH, fetcher, { revalidateOnFocus: false, shouldRetryOnError: false, dedupingInterval: 15 * 60_000 });
  const directory = useMemo(() => (data && !error ? shape(data) : null), [data, error]);
  return { directory, live: !!directory };
}
