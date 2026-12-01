import type { InboxItem, ItemMessage, ItemSource } from '../../../lib/api/types';
import { safeHttp, slackLink } from '../../../lib/format/slack-text';

// one entry per thread, PR or issue, however many sources the server still stores for it
export type SourceGroup = {
  key: string;
  kind: 'slack' | 'github' | 'linear' | 'other';
  source: ItemSource;
  sources: ItemSource[];
  label: string;
  href: string | null;
  messages: ItemMessage[];
};

const INTAKE = 'Gabbar intake';

export function threadKey(s: ItemSource): string {
  if (s.kind === 'slack') return 'slack:' + (s.conversationId ?? (s.channel && s.threadTs ? `${s.channel}:${s.threadTs}` : s.channel ?? s.id));
  if (s.kind === 'github' && s.repo && s.prNumber != null) return `github:${s.repo.toLowerCase()}#${s.prNumber}`;
  if (s.kind === 'linear' && (s.issueId || s.identifier)) return 'linear:' + (s.issueId ?? s.identifier);
  return `${s.kind}:${s.id}`;
}

export const sourceHrefOf = (s: ItemSource | undefined) => !s ? null : s.kind === 'slack' ? slackLink(s.permalink) : safeHttp(s.permalink);

// the thread root's link: the earliest source's permalink without the reply anchor
function rootHref(sources: ItemSource[]) {
  const first = sources.toSorted((a, b) => Number(a.fromTs ?? 0) - Number(b.fromTs ?? 0))[0];
  return sourceHrefOf(first) ?? sources.map(sourceHrefOf).find(Boolean) ?? null;
}

function labelOf(kind: SourceGroup['kind'], sources: ItemSource[]) {
  const s = sources[0]!;
  if (kind === 'github' && s.repo && s.prNumber != null) return `${s.repo.split('/').pop()}#${s.prNumber}`;
  if (kind === 'linear' && s.identifier) return s.identifier;
  return sources.find(x => x.label !== INTAKE)?.label ?? s.label;
}

export function groupSources(item: InboxItem): SourceGroup[] {
  const groups = new Map<string, SourceGroup>();
  const bySource = new Map<string, SourceGroup>();
  for (const s of item.sources) {
    const key = threadKey(s);
    let g = groups.get(key);
    if (!g) {
      const kind = s.kind === 'slack' || s.kind === 'github' || s.kind === 'linear' ? s.kind : 'other';
      g = { key, kind, source: s, sources: [], label: '', href: null, messages: [] };
      groups.set(key, g);
    }
    g.sources.push(s);
    bySource.set(s.id, g);
    for (const id of s.absorbedIds ?? []) bySource.set(id, g);
  }
  const slack = [...groups.values()].find(g => g.kind === 'slack');
  for (const m of item.messages) {
    const g = (m.sourceId && bySource.get(m.sourceId)) || slack;
    if (g) g.messages.push(m);
  }
  for (const g of groups.values()) {
    g.label = labelOf(g.kind, g.sources);
    g.href = rootHref(g.sources);
    g.source = g.sources.find(s => s.label !== INTAKE) ?? g.sources[0]!;
    g.messages = [...new Map(g.messages.map(m => [m.ts, m])).values()].toSorted((a, b) => Number(a.ts) - Number(b.ts));
  }
  return [...groups.values()];
}

export const SOURCE_TONE: Record<SourceGroup['kind'] | 'agent', string> = {
  slack: 'var(--source-slack)',
  github: 'var(--source-github)',
  linear: 'var(--source-linear)',
  agent: 'var(--source-agent)',
  other: 'var(--text-tertiary)',
};
export const toneOf = (s: ItemSource | undefined) => SOURCE_TONE[s?.kind === 'slack' || s?.kind === 'github' || s?.kind === 'linear' ? s.kind : 'other'];

// newest activity in a group: its latest message, else its sources' last timestamps
export function lastTs(g: SourceGroup) {
  const ts = [...g.messages.map(m => Number(m.ts)), ...g.sources.map(s => Number(s.toTs ?? s.fromTs ?? 0))];
  return Math.max(0, ...ts.filter(Number.isFinite));
}

// the tab an item opens on: the picked one while it still exists, else the newest
export function activeGroup(groups: SourceGroup[], picked: string | null) {
  return groups.find(g => g.key === picked) ?? groups.toSorted((a, b) => lastTs(b) - lastTs(a))[0];
}
