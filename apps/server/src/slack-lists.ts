import { config, SlackInboxMeta } from '@darbar/core';

// DAR-519: what the Slack-faithful composer needs to autocomplete: workspace users, user groups, channels Raj can see and
// custom emoji. Read with Raj's user token, cached 15 minutes in memory and in slack_inbox_meta, refreshed in the
// background while the old copy is served. Local Desk API only: nothing here reaches a shared board. The token is never logged.

export type SlackKind = 'users' | 'usergroups' | 'channels' | 'emoji';
export const SLACK_KINDS: readonly SlackKind[] = ['users', 'usergroups', 'channels', 'emoji'];
export type SlackListUser = { id: string; name: string; displayName: string; realName: string; avatarUrl: string | null; isMe: boolean };
export type SlackListGroup = { id: string; handle: string; name: string; memberCount: number };
export type SlackListChannel = { id: string; name: string; private: boolean; isMember: boolean };
export type SlackListEmoji = { name: string; url: string | null; aliasOf: string | null };
type Item = SlackListUser | SlackListGroup | SlackListChannel | SlackListEmoji;
export type SlackListResult = { items: Item[]; fetchedAt: string; stale: boolean };
export class SlackListError extends Error { constructor(readonly status: 502 | 503, message: string) { super(message); } }

const TTL_MS = 15 * 60_000;
const STORE_MAX_MS = 24 * 3600_000;
const PAGE_CAP = 20;
type Raw = Record<string, any>;
export type SlackGet = (method: string, params: Record<string, string>) => Promise<Raw>;
const liveGet: SlackGet = async (method, params) => {
  const r = await fetch(`${config.slackApiBase}/${method}?${new URLSearchParams(params)}`, {
    headers: { authorization: `Bearer ${config.slackUserToken}` }, signal: AbortSignal.timeout(20_000),
  });
  const j = await r.json().catch(() => ({ ok: false, error: `http_${r.status}` })) as Raw;
  if (!j.ok) throw new Error(/^[a-z_]{1,60}$/.test(String(j.error)) ? String(j.error) : 'slack_error');
  return j;
};
let get: SlackGet = liveGet;

const text = (v: unknown, max: number) => typeof v === 'string' ? v.trim().slice(0, max) : '';
const https = (v: unknown) => { try { const u = new URL(String(v)); return u.protocol === 'https:' ? u.href : null; } catch { return null; } };

async function paged(method: string, params: Record<string, string>, field: string) {
  const out: Raw[] = [];
  let cursor = '';
  for (let page = 0; page < PAGE_CAP; page++) {
    const j = await get(method, { ...params, ...(cursor ? { cursor } : {}) });
    out.push(...(Array.isArray(j[field]) ? j[field] : []));
    cursor = text(j.response_metadata?.next_cursor, 500);
    if (!cursor) break;
  }
  return out;
}

const FETCH: Record<SlackKind, () => Promise<Item[]>> = {
  async users() {
    const rows = await paged('users.list', { limit: '200' }, 'members');
    return rows.filter(u => !u.deleted && !u.is_bot && u.id !== 'USLACKBOT' && typeof u.id === 'string').map((u): SlackListUser => ({
      id: u.id, name: text(u.name, 80), displayName: text(u.profile?.display_name, 80) || text(u.profile?.real_name, 80) || text(u.name, 80),
      realName: text(u.profile?.real_name, 80) || text(u.real_name, 80), avatarUrl: https(u.profile?.image_48), isMe: u.id === config.gabbarOwnerId,
    })).sort((a, b) => a.displayName.localeCompare(b.displayName));
  },
  async usergroups() {
    const j = await get('usergroups.list', { include_count: 'true', include_disabled: 'false' });
    return (Array.isArray(j.usergroups) ? j.usergroups as Raw[] : []).filter(g => !g.date_delete && typeof g.id === 'string').map((g): SlackListGroup => ({
      id: g.id, handle: text(g.handle, 80), name: text(g.name, 120), memberCount: typeof g.user_count === 'number' ? g.user_count : 0,
    })).sort((a, b) => a.handle.localeCompare(b.handle));
  },
  async channels() {
    const rows = await paged('conversations.list', { types: 'public_channel,private_channel', exclude_archived: 'true', limit: '1000' }, 'channels');
    return rows.filter(c => typeof c.id === 'string' && c.name && !c.is_archived).map((c): SlackListChannel => ({
      id: c.id, name: text(c.name, 80), private: c.is_private === true, isMember: c.is_member === true,
    })).sort((a, b) => a.name.localeCompare(b.name));
  },
  async emoji() {
    const j = await get('emoji.list', {});
    const map = (j.emoji && typeof j.emoji === 'object' ? j.emoji : {}) as Record<string, unknown>;
    const resolve = (name: string): { url: string | null; aliasOf: string | null } => {
      let value = map[name], aliasOf: string | null = null;
      for (let hop = 0; hop < 5 && typeof value === 'string' && value.startsWith('alias:'); hop++) {
        aliasOf = value.slice(6);
        value = map[aliasOf];
      }
      return { url: typeof value === 'string' ? https(value) : null, aliasOf };
    };
    return Object.keys(map).filter(n => /^[a-z0-9_+-]{1,100}$/i.test(n)).sort().map((name): SlackListEmoji => ({ name, ...resolve(name) }));
  },
};

type Entry = { at: number; items: Item[] };
const memory = new Map<SlackKind, Entry>();
const inflight = new Map<SlackKind, Promise<Entry>>();

async function stored(kind: SlackKind): Promise<Entry | null> {
  try {
    const row = await SlackInboxMeta.findOne({ _id: 'dirlist:' + kind });
    const e = row ? JSON.parse(row.value) as Entry : null;
    return e && Array.isArray(e.items) && Date.now() - e.at < STORE_MAX_MS ? e : null;
  } catch { return null; }
}

function refresh(kind: SlackKind): Promise<Entry> {
  let p = inflight.get(kind);
  if (!p) {
    p = (async () => {
      const entry: Entry = { at: Date.now(), items: await FETCH[kind]() };
      memory.set(kind, entry);
      await SlackInboxMeta.updateOne({ _id: 'dirlist:' + kind }, { $set: { value: JSON.stringify(entry) } }, { upsert: true }).catch(() => {});
      return entry;
    })().finally(() => inflight.delete(kind));
    inflight.set(kind, p);
  }
  return p;
}

/** The cached list; past 15 minutes it is still served (stale: true) while one background refresh runs. */
export async function getSlackList(kind: SlackKind): Promise<SlackListResult> {
  if (!config.slackUserToken) throw new SlackListError(503, 'SLACK_USER_TOKEN is not set');
  let entry = memory.get(kind) ?? await stored(kind);
  if (entry && !memory.has(kind)) memory.set(kind, entry);
  if (!entry) {
    try { entry = await refresh(kind); } catch (e) {
      const code = e instanceof Error ? e.message : 'slack_error';
      throw new SlackListError(code === 'missing_scope' || code === 'not_allowed_token_type' ? 503 : 502, `Slack refused the ${kind} list: ${/^[a-z_]{1,60}$/.test(code) ? code : 'slack_error'}`);
    }
    return { items: entry.items, fetchedAt: new Date(entry.at).toISOString(), stale: false };
  }
  const stale = Date.now() - entry.at >= TTL_MS;
  if (stale) void refresh(kind).catch(() => {});
  return { items: entry.items, fetchedAt: new Date(entry.at).toISOString(), stale };
}

export const __slackListTest = {
  setGet(fn: SlackGet | null, keepCache = false) { get = fn ?? liveGet; if (!keepCache) { memory.clear(); inflight.clear(); } },
  age(kind: SlackKind, ms: number) { const e = memory.get(kind); if (e) e.at -= ms; },
  async settle() { await Promise.allSettled([...inflight.values()]); },
};
