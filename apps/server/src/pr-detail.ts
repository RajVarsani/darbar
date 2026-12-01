import { config } from '@darbar/core';

// DAR-508: a PR's GitHub conversation for the Desk PR tab. One `gh api graphql` call under gh's own login
// (the DAR-500 path: GH_TOKEN and GITHUB_TOKEN are stripped from the child env, no token in code or logs).
// Local Desk only; the route takes repo and number from the item's stored source, never from the request.

const QUERY = `query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){
number title body url state isDraft merged createdAt updatedAt mergedAt closedAt baseRefName headRefName additions deletions changedFiles
author{login avatarUrl} mergedBy{login avatarUrl}
labels(first:30){nodes{name color}}
comments(first:100){totalCount nodes{id body createdAt url author{login avatarUrl}}}
reviews(first:100){totalCount nodes{id state body createdAt url author{login avatarUrl}}}
reviewThreads(first:100){totalCount nodes{id isResolved isOutdated path line startLine comments(first:50){nodes{id body createdAt url diffHunk author{login avatarUrl} pullRequestReview{id}}}}}
commits(first:100){totalCount nodes{commit{oid messageHeadline committedDate url author{name user{login avatarUrl}}}}}
files(first:100){totalCount nodes{path additions deletions changeType}}
timelineItems(first:100,itemTypes:[HEAD_REF_FORCE_PUSHED_EVENT,MERGED_EVENT,CLOSED_EVENT,REOPENED_EVENT,READY_FOR_REVIEW_EVENT,CONVERT_TO_DRAFT_EVENT]){totalCount nodes{__typename
... on HeadRefForcePushedEvent{createdAt actor{login avatarUrl} beforeCommit{oid} afterCommit{oid}}
... on MergedEvent{createdAt actor{login avatarUrl} commit{oid}}
... on ClosedEvent{createdAt actor{login avatarUrl}}
... on ReopenedEvent{createdAt actor{login avatarUrl}}
... on ReadyForReviewEvent{createdAt actor{login avatarUrl}}
... on ConvertToDraftEvent{createdAt actor{login avatarUrl}}}}
last: commits(last:1){nodes{commit{statusCheckRollup{state contexts(first:50){totalCount nodes{__typename
... on CheckRun{name status conclusion detailsUrl}
... on StatusContext{context state targetUrl}}}}}}}
}}}`;

export type PrPerson = { login: string; avatarUrl: string | null };
export type PrDetail = {
  pr: {
    repo: string; number: number; url: string; title: string; body: string;
    state: 'open' | 'draft' | 'merged' | 'closed'; draft: boolean; merged: boolean;
    author: PrPerson; mergedBy: PrPerson | null; base: string; head: string;
    createdAt: string; updatedAt: string; mergedAt: string | null; closedAt: string | null;
    additions: number; deletions: number; changedFiles: number; labels: { name: string; color: string }[];
  };
  timeline: TimelineEntry[];
  files: { path: string; additions: number; deletions: number; changeType: string }[];
  checks: { state: string | null; total: number; runs: { name: string; status: string; conclusion: string | null; url: string | null }[] };
  truncated: { comments: boolean; reviews: boolean; threads: boolean; commits: boolean; files: boolean; events: boolean };
  fetchedAt: string;
};
export type ReviewComment = { id: string; author: PrPerson; body: string; createdAt: string; url: string; diffHunk: string };
export type ReviewThread = { id: string; path: string; line: number | null; startLine: number | null; resolved: boolean; outdated: boolean; comments: ReviewComment[] };
export type TimelineEntry =
  | { type: 'comment'; id: string; at: string; author: PrPerson; body: string; url: string }
  | { type: 'review'; id: string; at: string; author: PrPerson; state: 'approved' | 'changes_requested' | 'commented' | 'dismissed' | 'pending'; body: string; url: string; threads: ReviewThread[] }
  | { type: 'review_threads'; id: string; at: string; threads: ReviewThread[] }
  | { type: 'commit'; at: string; sha: string; message: string; author: PrPerson; url: string }
  | { type: 'force_push'; at: string; actor: PrPerson; before: string | null; after: string | null }
  | { type: 'merged' | 'closed' | 'reopened' | 'ready_for_review' | 'converted_to_draft'; at: string; actor: PrPerson | null; commit?: string | null };

type Raw = Record<string, any>;
const MAX_BODY = 100_000;
const MAX_TEXT = 20_000;
const text = (v: unknown, max = MAX_TEXT) => typeof v === 'string' ? v.slice(0, max) : '';
const iso = (v: unknown) => typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? v : '';
const safeUrl = (v: unknown) => { try { const u = new URL(String(v)); return u.protocol === 'https:' ? u.href : null; } catch { return null; } };
const count = (v: unknown) => typeof v === 'number' && Number.isFinite(v) ? v : 0;
const person = (u: Raw | null | undefined, fallback = 'ghost'): PrPerson => ({ login: text(u?.login, 80) || fallback, avatarUrl: safeUrl(u?.avatarUrl) });
const maybePerson = (u: Raw | null | undefined) => u?.login ? person(u) : null;
const nodes = (c: Raw | null | undefined): Raw[] => Array.isArray(c?.nodes) ? c!.nodes.filter((n: unknown) => n && typeof n === 'object') : [];
const REVIEW_STATE: Record<string, 'approved' | 'changes_requested' | 'commented' | 'dismissed' | 'pending'> = {
  APPROVED: 'approved', CHANGES_REQUESTED: 'changes_requested', COMMENTED: 'commented', DISMISSED: 'dismissed', PENDING: 'pending',
};
const EVENT: Record<string, 'merged' | 'closed' | 'reopened' | 'ready_for_review' | 'converted_to_draft'> = {
  MergedEvent: 'merged', ClosedEvent: 'closed', ReopenedEvent: 'reopened', ReadyForReviewEvent: 'ready_for_review', ConvertToDraftEvent: 'converted_to_draft',
};

/** Shape the GraphQL answer into the Desk contract. Pure: every field is coerced, nothing passes through untyped. */
export function buildPrDetail(repo: string, pr: Raw, now = new Date()): PrDetail {
  const merged = pr.merged === true;
  const draft = pr.isDraft === true;
  const state = merged ? 'merged' : String(pr.state).toUpperCase() === 'CLOSED' ? 'closed' : draft ? 'draft' : 'open';
  const threadOf = (t: Raw): ReviewThread => ({
    id: text(t.id, 100), path: text(t.path, 500), line: typeof t.line === 'number' ? t.line : null,
    startLine: typeof t.startLine === 'number' ? t.startLine : null, resolved: t.isResolved === true, outdated: t.isOutdated === true,
    comments: nodes(t.comments).map(c => ({ id: text(c.id, 100), author: person(c.author), body: text(c.body), createdAt: iso(c.createdAt),
      url: safeUrl(c.url) ?? '', diffHunk: text(c.diffHunk, 8000) })),
  });
  const threads = nodes(pr.reviewThreads).map(t => ({ review: nodes(t.comments)[0]?.pullRequestReview?.id as string | undefined, thread: threadOf(t) }))
    .filter(t => t.thread.comments.length);
  const byReview = new Map<string, ReviewThread[]>();
  const loose: { thread: ReviewThread }[] = [];
  const reviewIds = new Set(nodes(pr.reviews).map(r => r.id));
  for (const { review, thread } of threads) {
    if (review && reviewIds.has(review)) byReview.set(review, [...(byReview.get(review) ?? []), thread]); else loose.push({ thread });
  }

  const timeline: TimelineEntry[] = [
    ...nodes(pr.comments).map((c): TimelineEntry => ({ type: 'comment', id: text(c.id, 100), at: iso(c.createdAt), author: person(c.author), body: text(c.body), url: safeUrl(c.url) ?? '' })),
    ...nodes(pr.reviews).map((r): TimelineEntry => ({ type: 'review', id: text(r.id, 100), at: iso(r.createdAt), author: person(r.author),
      state: REVIEW_STATE[String(r.state)] ?? 'commented', body: text(r.body), url: safeUrl(r.url) ?? '', threads: byReview.get(r.id) ?? [] })),
    ...loose.map(({ thread }): TimelineEntry => ({ type: 'review_threads', id: thread.id, at: thread.comments[0]!.createdAt, threads: [thread] })),
    ...nodes(pr.commits).map((n): TimelineEntry => {
      const c = n.commit ?? {};
      return { type: 'commit', at: iso(c.committedDate), sha: text(c.oid, 40), message: text(c.messageHeadline, 300),
        author: c.author?.user?.login ? person(c.author.user) : { login: text(c.author?.name, 80) || 'unknown', avatarUrl: null }, url: safeUrl(c.url) ?? '' };
    }),
    ...nodes(pr.timelineItems).flatMap((e): TimelineEntry[] => {
      const at = iso(e.createdAt);
      if (e.__typename === 'HeadRefForcePushedEvent') {
        return [{ type: 'force_push', at, actor: person(e.actor), before: text(e.beforeCommit?.oid, 40) || null, after: text(e.afterCommit?.oid, 40) || null }];
      }
      const type = EVENT[String(e.__typename)];
      if (!type) return [];
      return [{ type, at, actor: maybePerson(e.actor), ...(type === 'merged' ? { commit: text(e.commit?.oid, 40) || null } : {}) }];
    }),
  ].filter(e => e.at).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));

  const rollup = nodes(pr.last)[0]?.commit?.statusCheckRollup;
  const runs = nodes(rollup?.contexts).map(c => c.__typename === 'CheckRun'
    ? { name: text(c.name, 200), status: text(c.status, 40).toLowerCase(), conclusion: text(c.conclusion, 40).toLowerCase() || null, url: safeUrl(c.detailsUrl) }
    : { name: text(c.context, 200), status: String(c.state).toUpperCase() === 'PENDING' || String(c.state).toUpperCase() === 'EXPECTED' ? 'in_progress' : 'completed',
      conclusion: text(c.state, 40).toLowerCase() || null, url: safeUrl(c.targetUrl) });

  return {
    pr: {
      repo, number: count(pr.number), url: safeUrl(pr.url) ?? `https://github.com/${repo}/pull/${count(pr.number)}`, title: text(pr.title, 500),
      body: text(pr.body, MAX_BODY), state, draft, merged, author: person(pr.author), mergedBy: maybePerson(pr.mergedBy),
      base: text(pr.baseRefName, 200), head: text(pr.headRefName, 200), createdAt: iso(pr.createdAt), updatedAt: iso(pr.updatedAt),
      mergedAt: iso(pr.mergedAt) || null, closedAt: iso(pr.closedAt) || null,
      additions: count(pr.additions), deletions: count(pr.deletions), changedFiles: count(pr.changedFiles),
      labels: nodes(pr.labels).map(l => ({ name: text(l.name, 80), color: /^[0-9a-fA-F]{6}$/.test(String(l.color)) ? String(l.color) : '888888' })),
    },
    timeline,
    files: nodes(pr.files).map(f => ({ path: text(f.path, 500), additions: count(f.additions), deletions: count(f.deletions), changeType: text(f.changeType, 20).toLowerCase() })),
    checks: { state: rollup?.state ? text(rollup.state, 20).toLowerCase() : null, total: count(rollup?.contexts?.totalCount) || runs.length, runs },
    truncated: {
      comments: count(pr.comments?.totalCount) > 100, reviews: count(pr.reviews?.totalCount) > 100, threads: count(pr.reviewThreads?.totalCount) > 100,
      commits: count(pr.commits?.totalCount) > 100, files: count(pr.files?.totalCount) > 100, events: count(pr.timelineItems?.totalCount) > 100,
    },
    fetchedAt: now.toISOString(),
  };
}

export type GraphqlRunner = (vars: { owner: string; name: string; number: number }) => Promise<unknown>;
async function ghGraphql(vars: { owner: string; name: string; number: number }): Promise<unknown> {
  const { GH_TOKEN: _a, GITHUB_TOKEN: _b, ...env } = process.env;
  const p = Bun.spawn([config.ghCli, 'api', 'graphql', '-f', 'query=' + QUERY, '-f', 'owner=' + vars.owner, '-f', 'name=' + vars.name, '-F', 'number=' + vars.number],
    { stdout: 'pipe', stderr: 'ignore', stdin: 'ignore', env: { ...env, GH_PROMPT_DISABLED: '1' } });
  const timer = setTimeout(() => p.kill(), 30_000);
  try {
    const [out, code] = await Promise.all([new Response(p.stdout).text(), p.exited]);
    if (code !== 0) throw new Error(`gh exited ${code}`);
    return JSON.parse(out);
  } finally { clearTimeout(timer); }
}
let run: GraphqlRunner = ghGraphql;

const TTL_MS = 5 * 60_000;
const MIN_REFRESH_MS = 15_000;
const CACHE_CAP = 100;
const cache = new Map<string, { at: number; detail: PrDetail }>();
const inflight = new Map<string, Promise<PrDetail>>();
const REPO = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/;

export class PrDetailError extends Error { constructor(readonly status: 404 | 502, message: string) { super(message); } }

/** Cached 5 minutes; `refresh` bypasses the cache but not more than once per 15 seconds per PR. Never throws the gh error text. */
export async function getPrDetail(repo: string, number: number, refresh = false): Promise<PrDetail & { cached: boolean }> {
  if (!REPO.test(repo) || !Number.isInteger(number) || number < 1) throw new PrDetailError(404, 'PR not found');
  const key = `${repo.toLowerCase()}#${number}`;
  const hit = cache.get(key);
  const age = hit ? Date.now() - hit.at : Infinity;
  if (hit && (age < (refresh ? MIN_REFRESH_MS : TTL_MS))) return { ...hit.detail, cached: true };
  let pending = inflight.get(key);
  if (!pending) {
    const [owner, name] = repo.split('/') as [string, string];
    pending = (async () => {
      let raw: any;
      try { raw = await run({ owner, name, number }); } catch { throw new PrDetailError(502, 'GitHub is unavailable'); }
      const pr = raw?.data?.repository?.pullRequest;
      if (!pr) throw new PrDetailError(404, 'PR not found or not visible to gh');
      const detail = buildPrDetail(repo.toLowerCase(), pr);
      cache.delete(key);
      cache.set(key, { at: Date.now(), detail });
      if (cache.size > CACHE_CAP) cache.delete(cache.keys().next().value!);
      return detail;
    })().finally(() => inflight.delete(key));
    inflight.set(key, pending);
  }
  try { return { ...(await pending), cached: false }; } catch (e) {
    if (hit && e instanceof PrDetailError && e.status === 502) return { ...hit.detail, cached: true };
    throw e;
  }
}

export const __prDetailTest = { setRunner(fn: GraphqlRunner | null) { run = fn ?? ghGraphql; cache.clear(); inflight.clear(); } };
