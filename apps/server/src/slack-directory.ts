import { config, SlackInboxMeta } from '@darbar/core';

// DAR-493: names and avatars for the native Desk renderer. Bot token, read-only, cached in memory
// and in slack_inbox_meta. Local Desk API only: nothing here reaches a shared board.

export type DirUser = { name: string; avatarUrl: string | null };
export type DirChannel = { name: string };
type Kind = 'user' | 'channel';
type Cached = { value: DirUser | DirChannel | null; at: number };

export const USER_ID = /^[UW][A-Z0-9]{2,20}$/;
export const CHANNEL_ID = /^[CG][A-Z0-9]{2,20}$/;
const HIT_TTL = 24 * 3600_000;
const MISS_TTL = 10 * 60_000;
const STORE_TTL = 7 * 24 * 3600_000;
const LOOKUP_MS = 2500;
const FETCH_PER_CALL = 25;
const CONCURRENCY = 5;
const MEM_CAP = 5000;
const memory = new Map<string, Cached>();

const text = (v: unknown, max: number) => typeof v === 'string' ? v.trim().slice(0, max) : '';
const safeAvatar = (v: unknown) => {
  if (typeof v !== 'string') return null;
  try { const u = new URL(v); return u.protocol === 'https:' ? u.href : null; } catch { return null; }
};

type SlackFetch = (method: string, id: string) => Promise<Record<string, any> | null>;
const liveFetch: SlackFetch = async (method, id) => {
  if (!config.slackBotToken) return null;
  const param = method === 'users.info' ? 'user' : 'channel';
  try {
    const r = await fetch(`${config.slackApiBase}/${method}?${param}=${encodeURIComponent(id)}`, {
      headers: { authorization: `Bearer ${config.slackBotToken}` }, signal: AbortSignal.timeout(LOOKUP_MS),
    });
    const j = await r.json().catch(() => null) as Record<string, any> | null;
    return j?.ok ? j : null;
  } catch { return null; }
};
let slackFetch: SlackFetch = liveFetch;
export const __directoryTest = { setFetch(f: SlackFetch | null) { slackFetch = f ?? liveFetch; memory.clear(); } };

function remember(key: string, value: Cached['value']) {
  memory.delete(key);
  memory.set(key, { value, at: Date.now() });
  if (memory.size > MEM_CAP) memory.delete(memory.keys().next().value!);
}

async function stored(key: string) {
  try {
    const row = await SlackInboxMeta.findOne({ _id: 'dir:' + key });
    const parsed = row ? JSON.parse(row.value) as { at: number; value: Cached['value'] } : null;
    return parsed && Date.now() - parsed.at < STORE_TTL && parsed.value ? parsed : null;
  } catch { return null; }
}

async function fetchEntry(kind: Kind, id: string): Promise<Cached['value']> {
  const j = await slackFetch(kind === 'user' ? 'users.info' : 'conversations.info', id);
  if (kind === 'user') {
    const p = j?.user?.profile;
    const name = text(p?.display_name, 80) || text(p?.real_name, 80) || text(j?.user?.real_name, 80) || text(j?.user?.name, 80);
    return j?.user && name ? { name, avatarUrl: safeAvatar(p?.image_72) } : null;
  }
  const name = text(j?.channel?.name, 80);
  return name ? { name } : null;
}

function fresh(key: string) {
  const hit = memory.get(key);
  return hit && Date.now() - hit.at < (hit.value ? HIT_TTL : MISS_TTL) ? hit : null;
}

/** Resolve ids to names. Unknown or unreachable ids are simply absent. At most FETCH_PER_CALL Slack calls per call. */
export async function resolveDirectory(userIds: Iterable<string>, channelIds: Iterable<string>) {
  const want: [Kind, string][] = [
    ...[...new Set(userIds)].filter(id => USER_ID.test(id)).map(id => ['user', id] as [Kind, string]),
    ...[...new Set(channelIds)].filter(id => CHANNEL_ID.test(id)).map(id => ['channel', id] as [Kind, string]),
  ];
  const todo: [Kind, string][] = [];
  for (const [kind, id] of want) {
    const key = kind + ':' + id;
    if (fresh(key)) continue;
    const row = await stored(key);
    if (row) remember(key, row.value); else todo.push([kind, id]);
  }
  const batch = todo.slice(0, FETCH_PER_CALL);
  for (let i = 0; i < batch.length; i += CONCURRENCY) {
    await Promise.all(batch.slice(i, i + CONCURRENCY).map(async ([kind, id]) => {
      const key = kind + ':' + id;
      const value = await fetchEntry(kind, id);
      remember(key, value);
      if (value) await SlackInboxMeta.updateOne({ _id: 'dir:' + key }, { $set: { value: JSON.stringify({ at: Date.now(), value }) } }, { upsert: true }).catch(() => {});
    }));
  }
  const users: Record<string, DirUser> = {};
  const channels: Record<string, DirChannel> = {};
  for (const [kind, id] of want) {
    const value = memory.get(kind + ':' + id)?.value;
    if (!value) continue;
    if (kind === 'user') users[id] = value as DirUser; else channels[id] = value as DirChannel;
  }
  return { users, channels };
}

export const MENTION_USER = /<@([UW][A-Z0-9]+)(?:\|[^>]*)?>/g;
export const MENTION_CHANNEL = /<#([CG][A-Z0-9]+)(?:\|([^>]*))?>/g;
