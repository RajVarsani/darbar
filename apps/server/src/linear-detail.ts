import { currentLinearClient } from './linear-sync';

// DAR-517: a Linear issue or project as the Desk Linear tab shows it. Raw answers come from the sync's own
// LinearClient (its key, never in an error or a log); this file only shapes and caches them. Local Desk only.

export type LinPerson = { name: string; avatarUrl: string | null };
export type LinState = { name: string; type: string; color: string | null };
export type LinLabel = { name: string; color: string | null };
type Raw = Record<string, any>;

const MAX_BODY = 100_000;
const MAX_TEXT = 20_000;
const text = (v: unknown, max = MAX_TEXT) => typeof v === 'string' ? v.slice(0, max) : '';
const iso = (v: unknown) => typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? v : null;
const day = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null;
const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v) ? v : null;
const safeUrl = (v: unknown) => { try { const u = new URL(String(v)); return u.protocol === 'https:' ? u.href : null; } catch { return null; } };
const color = (v: unknown) => typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v) ? v : null;
const nodes = (c: Raw | null | undefined): Raw[] => Array.isArray(c?.nodes) ? c!.nodes.filter((n: unknown) => n && typeof n === 'object') : [];
const person = (u: Raw | null | undefined): LinPerson | null => u && (u.displayName || u.name) ? { name: text(u.displayName || u.name, 100), avatarUrl: safeUrl(u.avatarUrl) } : null;
const state = (s: Raw | null | undefined): LinState | null => s?.name ? { name: text(s.name, 60), type: text(s.type, 20), color: color(s.color) } : null;
const label = (l: Raw): LinLabel => ({ name: text(l.name, 80), color: color(l.color) });
const PRIORITY = ['No priority', 'Urgent', 'High', 'Medium', 'Low'];
const priority = (v: unknown) => { const n = num(v); return n !== null && n >= 0 && n <= 4 ? PRIORITY[n]! : null; };
const issueRef = (i: Raw) => ({
  identifier: text(i.identifier, 30), title: text(i.title, 300), url: safeUrl(i.url), state: state(i.state), assignee: person(i.assignee),
});

export type LinearChange =
  | { field: 'state'; from: LinState | null; to: LinState | null }
  | { field: 'assignee'; from: LinPerson | null; to: LinPerson | null }
  | { field: 'priority' | 'title' | 'project' | 'cycle' | 'parent' | 'dueDate'; from: string | null; to: string | null }
  | { field: 'estimate'; from: number | null; to: number | null }
  | { field: 'labels'; added: LinLabel[]; removed: LinLabel[] }
  | { field: 'archived'; to: boolean };
export type LinearTimelineEntry =
  | { type: 'comment'; id: string; at: string; author: LinPerson | null; body: string; url: string | null; editedAt: string | null; replies: LinearReply[] }
  | { type: 'history'; id: string; at: string; actor: LinPerson | null; changes: LinearChange[] };
type LinearReply = { id: string; at: string; author: LinPerson | null; body: string; url: string | null; editedAt: string | null };

function changesOf(h: Raw): LinearChange[] {
  const out: LinearChange[] = [];
  if (h.fromState || h.toState) out.push({ field: 'state', from: state(h.fromState), to: state(h.toState) });
  if (h.fromAssignee || h.toAssignee) out.push({ field: 'assignee', from: person(h.fromAssignee), to: person(h.toAssignee) });
  if (h.fromPriority !== null && h.fromPriority !== undefined || h.toPriority !== null && h.toPriority !== undefined) {
    if (h.fromPriority !== h.toPriority) out.push({ field: 'priority', from: priority(h.fromPriority), to: priority(h.toPriority) });
  }
  const added = nodes({ nodes: h.addedLabels }).map(label), removed = nodes({ nodes: h.removedLabels }).map(label);
  if (added.length || removed.length) out.push({ field: 'labels', added, removed });
  if (h.fromEstimate !== null && h.fromEstimate !== undefined || h.toEstimate !== null && h.toEstimate !== undefined) out.push({ field: 'estimate', from: num(h.fromEstimate), to: num(h.toEstimate) });
  if (h.fromDueDate || h.toDueDate) out.push({ field: 'dueDate', from: day(h.fromDueDate), to: day(h.toDueDate) });
  if (h.fromTitle || h.toTitle) out.push({ field: 'title', from: text(h.fromTitle, 300) || null, to: text(h.toTitle, 300) || null });
  if (h.fromProject || h.toProject) out.push({ field: 'project', from: text(h.fromProject?.name, 200) || null, to: text(h.toProject?.name, 200) || null });
  if (h.fromCycle || h.toCycle) out.push({ field: 'cycle', from: cycleName(h.fromCycle), to: cycleName(h.toCycle) });
  if (h.fromParent || h.toParent) out.push({ field: 'parent', from: text(h.fromParent?.identifier, 30) || null, to: text(h.toParent?.identifier, 30) || null });
  if (h.archived === true) out.push({ field: 'archived', to: true });
  return out;
}
const cycleName = (c: Raw | null | undefined) => c ? text(c.name, 100) || (num(c.number) !== null ? `Cycle ${c.number}` : null) : null;

const PR_URL = /^https:\/\/github\.com\/([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)\/pull\/(\d+)/;

export function buildIssueDetail(i: Raw, now = new Date()) {
  const all = nodes(i.comments);
  const replies = new Map<string, LinearReply[]>();
  const tops: Raw[] = [];
  const ids = new Set(all.map(c => c.id));
  for (const c of all) {
    const parent = c.parent?.id;
    if (parent && ids.has(parent)) replies.set(parent, [...(replies.get(parent) ?? []), c as never]); else tops.push(c);
  }
  const reply = (c: Raw): LinearReply => ({ id: text(c.id, 60), at: iso(c.createdAt) ?? '', author: person(c.user), body: text(c.body), url: safeUrl(c.url), editedAt: iso(c.editedAt) });
  const timeline: LinearTimelineEntry[] = [
    ...tops.map((c): LinearTimelineEntry => ({ type: 'comment', ...reply(c),
      replies: (replies.get(c.id) ?? []).map(reply).filter(r => r.at).sort((a, b) => Date.parse(a.at) - Date.parse(b.at)) })),
    ...nodes(i.history).flatMap((h): LinearTimelineEntry[] => {
      const changes = changesOf(h);
      return changes.length && iso(h.createdAt) ? [{ type: 'history', id: text(h.id, 60), at: iso(h.createdAt)!, actor: person(h.actor), changes }] : [];
    }),
  ].filter(e => e.at).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const attachments = nodes(i.attachments).map(a => ({ id: text(a.id, 60), title: text(a.title, 300), subtitle: text(a.subtitle, 300) || null,
    url: safeUrl(a.url), sourceType: text(a.sourceType, 40) || null, createdAt: iso(a.createdAt) }));
  const linkedPrs = attachments.flatMap(a => {
    const m = a.url ? PR_URL.exec(a.url) : null;
    return m ? [{ repo: `${m[1]}/${m[2]}`.toLowerCase(), number: Number(m[3]), url: a.url!, title: a.title }] : [];
  });
  return {
    kind: 'issue' as const,
    id: text(i.id, 60), identifier: text(i.identifier, 30), url: safeUrl(i.url), title: text(i.title, 500), description: text(i.description, MAX_BODY),
    state: state(i.state), priority: { value: num(i.priority), label: text(i.priorityLabel, 20) || priority(i.priority) },
    assignee: person(i.assignee), creator: person(i.creator),
    team: i.team ? { key: text(i.team.key, 20), name: text(i.team.name, 100) } : null,
    project: i.project ? { name: text(i.project.name, 200), slugId: text(i.project.slugId, 40), url: safeUrl(i.project.url) } : null,
    cycle: i.cycle ? { number: num(i.cycle.number), name: text(i.cycle.name, 100) || null, startsAt: iso(i.cycle.startsAt), endsAt: iso(i.cycle.endsAt) } : null,
    labels: nodes(i.labels).map(label), estimate: num(i.estimate), dueDate: day(i.dueDate),
    createdAt: iso(i.createdAt), updatedAt: iso(i.updatedAt), startedAt: iso(i.startedAt), completedAt: iso(i.completedAt),
    canceledAt: iso(i.canceledAt), archivedAt: iso(i.archivedAt),
    parent: i.parent?.identifier ? issueRef(i.parent) : null,
    children: nodes(i.children).map(issueRef),
    attachments, linkedPrs, timeline,
    truncated: { comments: all.length >= 100, history: nodes(i.history).length >= 100, children: nodes(i.children).length >= 50, attachments: attachments.length >= 30 },
    fetchedAt: now.toISOString(),
  };
}

const HEALTH: Record<string, 'onTrack' | 'atRisk' | 'offTrack'> = { onTrack: 'onTrack', atRisk: 'atRisk', offTrack: 'offTrack' };
export function buildProjectDetail(p: Raw, now = new Date()) {
  const issues = nodes(p.issues).map(issueRef);
  return {
    kind: 'project' as const,
    id: text(p.id, 60), slugId: text(p.slugId, 40), name: text(p.name, 300), url: safeUrl(p.url), description: text(p.description, 2000),
    content: text(p.content, MAX_BODY), color: color(p.color), icon: text(p.icon, 40) || null,
    status: state(p.status), priority: num(p.priority), progress: Math.min(1, Math.max(0, num(p.progress) ?? 0)),
    health: HEALTH[String(p.health)] ?? null,
    startDate: day(p.startDate), targetDate: day(p.targetDate), createdAt: iso(p.createdAt), updatedAt: iso(p.updatedAt),
    completedAt: iso(p.completedAt), canceledAt: iso(p.canceledAt),
    lead: person(p.lead), members: nodes(p.members).flatMap(m => person(m) ?? []),
    teams: nodes(p.teams).map(t => ({ key: text(t.key, 20), name: text(t.name, 100) })),
    milestones: nodes(p.projectMilestones).sort((a, b) => (num(a.sortOrder) ?? 0) - (num(b.sortOrder) ?? 0))
      .map(m => ({ id: text(m.id, 60), name: text(m.name, 200), description: text(m.description, 2000) || null, targetDate: day(m.targetDate) })),
    updates: nodes(p.projectUpdates).map(u => ({ id: text(u.id, 60), body: text(u.body), health: HEALTH[String(u.health)] ?? null,
      createdAt: iso(u.createdAt), url: safeUrl(u.url), author: person(u.user) })),
    issues,
    truncated: { members: nodes(p.members).length >= 25, milestones: nodes(p.projectMilestones).length >= 25, issues: issues.length >= 50 },
    fetchedAt: now.toISOString(),
  };
}
export type LinearIssueDetail = ReturnType<typeof buildIssueDetail>;
export type LinearProjectDetail = ReturnType<typeof buildProjectDetail>;
export type LinearDetail = LinearIssueDetail | LinearProjectDetail;

const TTL_MS = 5 * 60_000;
const MIN_REFRESH_MS = 15_000;
const CACHE_CAP = 100;
const cache = new Map<string, { at: number; detail: LinearDetail }>();
const inflight = new Map<string, Promise<LinearDetail>>();
export class LinearDetailError extends Error { constructor(readonly status: 404 | 502 | 503, message: string) { super(message); } }
export const __linearDetailTest = { reset() { cache.clear(); inflight.clear(); } };

/** Cached 5 minutes; `refresh` bypasses the cache but not more than once per 15 seconds per key. Never throws Linear's own error text. */
export async function getLinearDetail(entity: 'issue' | 'project', ref: string, refresh = false): Promise<LinearDetail & { cached: boolean }> {
  const client = currentLinearClient();
  const fetchRaw = entity === 'issue' ? client?.issueDetail?.bind(client) : client?.projectDetail?.bind(client);
  if (!client || !fetchRaw) throw new LinearDetailError(503, 'Linear is not configured');
  const key = `${entity}:${ref.toUpperCase()}`;
  const hit = cache.get(key);
  const age = hit ? Date.now() - hit.at : Infinity;
  if (hit && age < (refresh ? MIN_REFRESH_MS : TTL_MS)) return { ...hit.detail, cached: true };
  let pending = inflight.get(key);
  if (!pending) {
    pending = (async () => {
      let raw: unknown;
      try { raw = await fetchRaw(ref); } catch { throw new LinearDetailError(502, 'Linear is unavailable'); }
      if (!raw || typeof raw !== 'object') throw new LinearDetailError(404, 'Not found or not visible to the Linear key');
      const detail = entity === 'issue' ? buildIssueDetail(raw as Raw) : buildProjectDetail(raw as Raw);
      cache.delete(key);
      cache.set(key, { at: Date.now(), detail });
      if (cache.size > CACHE_CAP) cache.delete(cache.keys().next().value!);
      return detail;
    })().finally(() => inflight.delete(key));
    inflight.set(key, pending);
  }
  try { return { ...(await pending), cached: false }; } catch (e) {
    if (hit && e instanceof LinearDetailError && e.status === 502) return { ...hit.detail, cached: true };
    throw e;
  }
}
