import type { SlackDirectory } from '../../../../lib/api/slack-directory';
import type { InboxItem } from '../../../../lib/api/types';
import { EMOJI_NAMES, emoji } from '../../sources/emoji';
import type { Token, Trigger } from './editing';

export type Candidate = {
  key: string;
  kind: 'user' | 'group' | 'channel' | 'special' | 'emoji';
  label: string; // what the row shows in bold
  sub?: string; // handle, member count, private flag
  avatarUrl?: string | null;
  glyph?: string | null; // a standard emoji
  insert: string; // what goes into the box
  token?: Token;
};

const SPECIAL = [
  { name: 'here', sub: 'Notify everyone online in this channel' },
  { name: 'channel', sub: 'Notify everyone in this channel' },
];

// people, groups, channels and emoji: the live directory first, then what the inbox already knows
export function sources(dir: SlackDirectory | null, item: InboxItem, names: Record<string, string>) {
  const users = new Map<string, { id: string; name: string; handle?: string | null; avatarUrl?: string | null }>();
  for (const u of dir?.users ?? []) users.set(u.id, { id: u.id, name: u.name, handle: u.handle, avatarUrl: u.avatarUrl });
  for (const [id, u] of Object.entries(item.users ?? {})) if (!users.has(id)) users.set(id, { id, name: u.name, avatarUrl: u.avatarUrl });
  for (const [id, n] of Object.entries(names)) if (!users.has(id) && /^[UW][A-Z0-9]+$/.test(id)) users.set(id, { id, name: n });
  for (const m of item.messages) if (m.user && !users.has(m.user) && m.userName) users.set(m.user, { id: m.user, name: m.userName, avatarUrl: m.author?.avatarUrl ?? null });
  const channels = new Map<string, { id: string; name: string; isPrivate?: boolean }>();
  for (const c of dir?.channels ?? []) channels.set(c.id, c);
  for (const [id, c] of Object.entries(item.channels ?? {})) if (!channels.has(id)) channels.set(id, { id, name: c.name });
  for (const s of item.sources) if (s.kind === 'slack' && s.channel && s.label.startsWith('#') && !channels.has(s.channel)) channels.set(s.channel, { id: s.channel, name: s.label.slice(1) });
  return { users: [...users.values()], groups: dir?.groups ?? [], channels: [...channels.values()], custom: dir?.emoji ?? [] };
}

const rank = (q: string, ...fields: (string | null | undefined)[]) => {
  const query = q.toLowerCase();
  let best = -1;
  for (const f of fields) {
    const v = (f ?? '').toLowerCase();
    if (!v) continue;
    if (v.startsWith(query)) best = Math.max(best, 2);
    else if (v.split(/[\s._-]+/).some(w => w.startsWith(query))) best = Math.max(best, 1);
    else if (v.includes(query)) best = Math.max(best, 0);
  }
  return best;
};

export function candidates(t: Trigger, src: ReturnType<typeof sources>, max = 8): Candidate[] {
  const q = t.query;
  if (t.kind === '@') {
    const people = src.users
      .map(u => ({ u, r: q ? rank(q, u.name, u.handle) : 0 })).filter(x => x.r >= 0)
      .toSorted((a, b) => b.r - a.r || a.u.name.localeCompare(b.u.name)).slice(0, max)
      .map(({ u }): Candidate => ({ key: 'u' + u.id, kind: 'user', label: u.name, sub: u.handle && u.handle !== u.name ? u.handle : undefined, avatarUrl: u.avatarUrl,
        insert: '@' + u.name, token: { text: '@' + u.name, wire: `<@${u.id}>`, kind: 'user' } }));
    const groups = src.groups.filter(g => !q || rank(q, g.handle, g.name) >= 0).slice(0, 4)
      .map((g): Candidate => ({ key: 'g' + g.id, kind: 'group', label: g.handle, sub: [g.name, g.memberCount != null ? `${g.memberCount} members` : null].filter(Boolean).join(' · '),
        insert: '@' + g.handle, token: { text: '@' + g.handle, wire: `<!subteam^${g.id}|@${g.handle}>`, kind: 'group' } }));
    const special = SPECIAL.filter(s => !q || s.name.startsWith(q.toLowerCase()))
      .map((s): Candidate => ({ key: 's' + s.name, kind: 'special', label: s.name, sub: s.sub, insert: '@' + s.name, token: { text: '@' + s.name, wire: `<!${s.name}>`, kind: 'special' } }));
    return [...people, ...groups, ...special];
  }
  if (t.kind === '#') {
    return src.channels.map(c => ({ c, r: q ? rank(q, c.name) : 0 })).filter(x => x.r >= 0)
      .toSorted((a, b) => b.r - a.r || a.c.name.localeCompare(b.c.name)).slice(0, max)
      .map(({ c }): Candidate => ({ key: 'c' + c.id, kind: 'channel', label: c.name, sub: c.isPrivate ? 'private' : undefined,
        insert: '#' + c.name, token: { text: '#' + c.name, wire: `<#${c.id}|${c.name}>`, kind: 'channel' } }));
  }
  const query = q.toLowerCase();
  const std = EMOJI_NAMES.filter(n => n.includes(query)).toSorted((a, b) => Number(!a.startsWith(query)) - Number(!b.startsWith(query)) || a.length - b.length)
    .map((n): Candidate => ({ key: 'e' + n, kind: 'emoji', label: `:${n}:`, glyph: emoji(n), insert: `:${n}:` }));
  const custom = src.custom.filter(e => e.name.includes(query))
    .map((e): Candidate => ({ key: 'x' + e.name, kind: 'emoji', label: `:${e.name}:`, avatarUrl: e.url, glyph: e.url ? null : emoji(e.aliasOf ?? ''), insert: `:${e.name}:` }));
  const ordered = [...custom.filter(c => c.label.startsWith(':' + query)), ...std, ...custom.filter(c => !c.label.startsWith(':' + query))];
  // an exact name wins, standard or custom
  return [...ordered.filter(c => c.label === `:${query}:`), ...ordered.filter(c => c.label !== `:${query}:`)].slice(0, max);
}
