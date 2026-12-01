import { createHash } from 'node:crypto';
import type { InboxGithubSource, InboxItemSource, InboxLinearSource, InboxSlackSource, SlackInboxMessage } from '@darbar/core';

// DAR-493: an item holds ONE source per thread. Slack: channel + thread root (conversationId).
// GitHub: repo#number. Linear: issue id. Joining a message to a known thread grows that source.

const RECEIPT = /^added to\s+(?:<https?:\/\/[^>]*[?&]item=[^>]*>|[^\n<>]{0,40}\b(?:inbox|desk) item)\s*[.!]?\s*$/i;

/** Gabbar's old "Added to Raj's inbox item." post. Real Gabbar replies stay thread content. */
export const isGabbarReceipt = (m: Pick<SlackInboxMessage, 'text' | 'via' | 'bot'>) =>
  (m.via === 'gabbar' || m.bot === true) && RECEIPT.test(m.text.trim());

export function sourceKey(s: InboxItemSource): string {
  switch (s.kind) {
    case 'slack': return 'slack:' + s.conversationId;
    case 'github': return 'github:' + s.repo + '#' + s.prNumber;
    case 'linear': return 'linear:' + s.identifier.toUpperCase();
    default: return s.kind + ':' + s.id;
  }
}

const itemKey = (...parts: string[]) => createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 32);
const num = (ts: string) => Number(ts);
const union = (...lists: (string[] | undefined)[]) => [...new Set(lists.flatMap(l => l ?? []))];
const byTs = (a: string, b: string) => num(a) - num(b);
const rest = <T extends { absorbedIds?: string[] }>(survivor: string, ids: (string[] | undefined)[], extra: string) =>
  union(...ids, [extra]).filter(id => id !== survivor) as T['absorbedIds'];

function mergeSlack(a: InboxSlackSource, b: InboxSlackSource): InboxSlackSource {
  const messages = new Map<string, SlackInboxMessage>();
  for (const m of [...(a.sourceMessages ?? []), ...(a.gabbarMessage ? [a.gabbarMessage] : []),
    ...(b.sourceMessages ?? []), ...(b.gabbarMessage ? [b.gabbarMessage] : [])]) {
    if (!isGabbarReceipt(m)) messages.set(m.ts, { ...messages.get(m.ts), ...m });
  }
  const kept = [...messages.values()].sort((x, y) => byTs(x.ts, y.ts));
  const exact = a.messageTs && b.messageTs;
  const messageTs = exact ? union(a.messageTs, b.messageTs, kept.map(m => m.ts)).sort(byTs) : undefined;
  const all = messageTs ?? [a.fromTs, a.toTs, b.fromTs, b.toTs];
  const fromTs = all.reduce((m, ts) => num(ts) < num(m) ? ts : m, all[0]!);
  const toTs = all.reduce((m, ts) => num(ts) > num(m) ? ts : m, all[0]!);
  const intakeTs = union(a.intakeTs, b.intakeTs, a.gabbarMessage ? [a.gabbarMessage.ts] : [], b.gabbarMessage ? [b.gabbarMessage.ts] : []).sort(byTs);
  const earlier = num(b.fromTs) < num(a.fromTs) ? b : a;
  const reviewPrs = union(a.reviewPrs, b.reviewPrs);
  const absorbedIds = rest<InboxSlackSource>(a.id, [a.absorbedIds, b.absorbedIds], b.id);
  // no undefined values: the Mongo driver would store them as null
  const { gabbarMessage: _g, messageTs: _t, sourceMessages: _s, intakeTs: _i, reviewPrs: _r, absorbedIds: _x, ...base } = a;
  return {
    ...base, fromTs, toTs, permalink: earlier.permalink,
    threadTs: a.threadTs ?? b.threadTs,
    label: a.label !== 'Gabbar intake' ? a.label : b.label,
    participantIds: union(a.participantIds, b.participantIds),
    ...(messageTs ? { messageTs } : {}),
    ...(kept.length ? { sourceMessages: kept } : {}),
    ...(intakeTs.length ? { intakeTs } : {}),
    ...(reviewPrs.length ? { reviewPrs } : {}),
    ...(absorbedIds?.length ? { absorbedIds } : {}),
  };
}

const dedupe = <T>(rows: T[], key: (row: T) => string) => [...new Map(rows.map(r => [key(r), r])).values()];

function reviewsOf(a: InboxGithubSource, b: InboxGithubSource, entry: (s: InboxGithubSource) => NonNullable<InboxGithubSource['reviews']>) {
  const reviews = dedupe([...(a.reviews ?? entry(a)), ...(b.reviews ?? entry(b))], r => r.reviewId);
  return reviews.length ? { reviews } : {};
}

function mergeGithub(a: InboxGithubSource, b: InboxGithubSource): InboxGithubSource {
  const entry = (s: InboxGithubSource) => s.reviewId ? [{ reviewId: s.reviewId, author: s.author ?? '', state: s.state ?? '', permalink: s.permalink }] : [];
  const absorbedIds = rest<InboxGithubSource>(a.id, [a.absorbedIds, b.absorbedIds], b.id);
  const { reviews: _a, ...head } = b;
  return {
    ...head, id: a.id, ...(absorbedIds?.length ? { absorbedIds } : {}),
    ...(head.reviewId === undefined && a.reviewId !== undefined ? { reviewId: a.reviewId, ...(a.author ? { author: a.author } : {}), ...(a.state ? { state: a.state } : {}) } : {}),
    ...(head.title === undefined && a.title !== undefined ? { title: a.title } : {}),
    ...(head.prState === undefined && a.prState !== undefined ? { prState: a.prState } : {}),
    ...reviewsOf(a, b, entry),
  };
}

function mergeLinear(a: InboxLinearSource, b: InboxLinearSource): InboxLinearSource {
  const entry = (s: InboxLinearSource) => ({ event: s.event, detail: s.detail, permalink: s.permalink });
  const updates = dedupe([...(a.updates ?? [entry(a)]), ...(b.updates ?? [entry(b)])], u => u.event + '|' + u.detail + '|' + u.permalink);
  const absorbedIds = rest<InboxLinearSource>(a.id, [a.absorbedIds, b.absorbedIds], b.id);
  const { updates: _a, ...head } = b;
  return {
    ...head, id: a.id, ...(absorbedIds?.length ? { absorbedIds } : {}),
    event: updates.some(u => u.event === 'mention') ? 'mention' : 'status', updates,
    ...(head.stateType === undefined && a.stateType !== undefined ? { stateType: a.stateType } : {}),
    ...(head.issueId === undefined && a.issueId !== undefined ? { issueId: a.issueId } : {}),
  };
}

/** Fold `b` into `a` (same sourceKey). The survivor keeps `a`'s id and remembers `b`'s. */
export function mergeSource(a: InboxItemSource, b: InboxItemSource): InboxItemSource {
  if (a.kind === 'slack' && b.kind === 'slack') return mergeSlack(a, b);
  if (a.kind === 'github' && b.kind === 'github') return mergeGithub(a, b);
  if (a.kind === 'linear' && b.kind === 'linear') return mergeLinear(a, b);
  return a;
}

/** a source id the item already holds, either as a survivor or folded into one */
export const holdsSourceId = (sources: InboxItemSource[], id: string) =>
  sources.some(s => s.id === id || (s as { absorbedIds?: string[] }).absorbedIds?.includes(id));

/** Append `incoming` to an item's sources, folding it into the source for the same thread. */
export function addSource(sources: InboxItemSource[], incoming: InboxItemSource) {
  if (holdsSourceId(sources, incoming.id)) return { sources, changed: false };
  const key = sourceKey(incoming);
  const at = sources.findIndex(s => sourceKey(s) === key);
  if (at === -1) return { sources: [...sources, incoming], changed: true };
  // one source per key: fold any duplicates an older writer left behind, then the incoming one
  const merged = sources.reduce<InboxItemSource>((all, s, i) => i > at && sourceKey(s) === key ? mergeSource(all, s) : all, sources[at]!);
  const next = sources.flatMap((s, i) => i === at ? [mergeSource(merged, incoming)] : sourceKey(s) === key ? [] : [s]);
  return { sources: next, changed: true };
}

export type CollapseStats = { receiptsRemoved: number; emptySourcesDropped: number };

/** Remove receipt messages from a stored slack source. `known` adds receipt ts that live only in the thread cache. */
export function stripReceipts(s: InboxSlackSource, known: Set<string> = new Set()): { source: InboxSlackSource; removed: string[] } {
  const own = [...(s.sourceMessages ?? []), ...(s.gabbarMessage ? [s.gabbarMessage] : [])].filter(isGabbarReceipt).map(m => m.ts);
  const drop = new Set([...own, ...[...known].filter(ts => s.messageTs?.includes(ts))]);
  if (!drop.size) return { source: s, removed: [] };
  const messageTs = s.messageTs?.filter(ts => !drop.has(ts));
  const sourceMessages = s.sourceMessages?.filter(m => !drop.has(m.ts));
  const { gabbarMessage, ...base } = s;
  const keepGabbar = gabbarMessage && !drop.has(gabbarMessage.ts) ? { gabbarMessage } : {};
  const span = messageTs?.length ? messageTs : null;
  return {
    removed: [...drop],
    source: {
      ...base, ...keepGabbar,
      ...(messageTs ? { messageTs } : {}), ...(sourceMessages ? { sourceMessages } : {}),
      ...(span ? {
        fromTs: span.reduce((m, ts) => num(ts) < num(m) ? ts : m, span[0]!),
        toTs: span.reduce((m, ts) => num(ts) > num(m) ? ts : m, span[0]!),
      } : {}),
    },
  };
}

const empty = (s: InboxItemSource) => s.kind === 'slack' && !!s.messageTs && s.messageTs.length === 0;

/** The migration's per-item step: strip receipts, then one source per thread. Pure. */
export function collapseItemSources(sources: InboxItemSource[], receiptTs: Map<string, Set<string>> = new Map()) {
  const idMap = new Map<string, string>();
  const removed = new Set<string>();
  const stripped = sources.map(s => {
    if (s.kind !== 'slack') return s;
    const r = stripReceipts(s, receiptTs.get(s.conversationId));
    for (const ts of r.removed) removed.add(s.channel + ':' + ts);
    return r.source;
  });
  const live = stripped.filter(s => !empty(s));
  const kept = live.length ? live : stripped.slice(0, 1);
  const dropped = stripped.filter(s => !kept.includes(s));
  const out: InboxItemSource[] = [];
  for (const s of kept) {
    const at = out.findIndex(o => sourceKey(o) === sourceKey(s));
    if (at === -1) { out.push(s); continue; }
    const survivor = out[at]!;
    out[at] = mergeSource(survivor, s);
    idMap.set(s.id, survivor.id);
    for (const id of (s as { absorbedIds?: string[] }).absorbedIds ?? []) idMap.set(id, survivor.id);
  }
  for (const s of dropped) idMap.set(s.id, out[0]!.id);
  return { sources: out, idMap, receiptsRemoved: removed.size, receiptTs: removed, emptySourcesDropped: dropped.length };
}

// DAR-506: every PR and Linear issue a thread links is a source of the item.
export const MENTION_CAP = 30;
const PR_URL = /https?:\/\/(?:www\.)?github\.com\/([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9._-]{1,100})\/pull\/([1-9]\d{0,9})(?![\d])/g;
const LINEAR_PROJECT_URL = /https?:\/\/linear\.app\/[A-Za-z0-9-]+\/project\/([A-Za-z0-9-]+)-([0-9a-f]{12})(?![\w])/g;
const LINEAR_URL = /https?:\/\/linear\.app\/[A-Za-z0-9-]+\/issue\/([A-Za-z][A-Za-z0-9]{0,9}-[1-9]\d{0,8})(?![\w])/g;

/** PR and Linear sources for the links in `texts`: plain URLs and Slack <url|label> both match. Deduped, capped, in first-seen order. */
export function mentionSources(texts: string[]): (InboxGithubSource | InboxLinearSource)[] {
  const out = new Map<string, InboxGithubSource | InboxLinearSource>();
  for (const text of texts) {
    for (const [, owner, name, n] of text.matchAll(PR_URL)) {
      const repo = (owner + '/' + name).toLowerCase();
      const key = 'github:' + repo + '#' + n;
      if (!out.has(key)) out.set(key, { kind: 'github', id: itemKey('github-link', repo, n!), repo, prNumber: Number(n),
        permalink: `https://github.com/${repo}/pull/${n}`, label: repo + '#' + n });
    }
    for (const [, ident] of text.matchAll(LINEAR_URL)) {
      const identifier = ident!.toUpperCase();
      const key = 'linear:' + identifier;
      if (!out.has(key)) out.set(key, { kind: 'linear', id: itemKey('linear-link', identifier), identifier, event: 'mention',
        detail: 'linked in Slack', permalink: `https://linear.app/issue/${identifier}`, label: identifier });
    }
    for (const [url, slug, slugId] of text.matchAll(LINEAR_PROJECT_URL)) {
      const key = 'linear:PROJECT:' + slugId!.toUpperCase();
      if (!out.has(key)) {
        const name = slug!.split('-').filter(Boolean).map(w => w[0]!.toUpperCase() + w.slice(1)).join(' ').slice(0, 120);
        out.set(key, { kind: 'linear', id: itemKey('linear-link', 'project', slugId!), identifier: 'project:' + slugId, entity: 'project', slugId: slugId!,
          event: 'mention', detail: 'linked in Slack', permalink: url.split(/[?#]/)[0]!.replace(/^http:/, 'https:'), label: name || 'Linear project' });
      }
    }
  }
  return [...out.values()].slice(0, MENTION_CAP);
}

const TERMINAL_LINEAR = new Set(['completed', 'canceled', 'duplicate']);
/** a PR is finished when merged or closed */
export const prFinished = (s: InboxGithubSource) => s.prState === 'merged' || s.prState === 'closed';
export const linearFinished = (s: InboxLinearSource) =>
  TERMINAL_LINEAR.has(s.stateType ?? '') || (s.stateType === undefined && s.event === 'status' && TERMINAL_LINEAR.has(s.detail));

/** The close rule: PR sources exist and every one is finished, and every Linear source is done or canceled. */
export function prsFinished(sources: InboxItemSource[]) {
  const prs = sources.filter((s): s is InboxGithubSource => s.kind === 'github');
  // a linked project is context, not something that gets done
  const issues = sources.filter((s): s is InboxLinearSource => s.kind === 'linear' && s.entity !== 'project');
  return prs.length > 0 && prs.every(prFinished) && issues.every(linearFinished);
}
