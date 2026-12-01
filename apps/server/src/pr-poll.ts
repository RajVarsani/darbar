import { config, InboxItems } from '@darbar/core';
import { writeInbox } from './inbox-items';
import { signalFinishedPrs } from './item-autoclose';
import { signalItem } from './item-decide';

// DAR-528/534: a merged PR reaches the central item decision within a minute as a signal. Every PR source of an open item that is not yet merged or closed is
// polled in batched GraphQL queries (one alias per PR, 40 per query) under gh's own login, separate from the triage cycle's
// gh budget. Only a change is written; finished PR sets are signalled right after. Nothing is posted anywhere; no token in code or logs.

export type PollPr = { owner: string; name: string; number: number };
export type PrFacts = { state: 'open' | 'draft' | 'merged' | 'closed'; title: string; base?: string; mergeOid?: string; mergedAt?: string };
/** DAR-540: one entry per merged PR: is its merge commit in main? 'IDENTICAL' | 'BEHIND' = yes, 'AHEAD' | 'DIVERGED' = no, null = unknown */
export type CompareRunner = (list: { owner: string; name: string; oid: string }[]) => Promise<(string | null)[]>;
/** DAR-540: content fallback for a DIVERGED compare (stage->main releases rewrite commits): does main's history since the merge carry this PR's number? true = found, false = not found */
export type ScanRunner = (list: { owner: string; name: string; number: number; since: string }[]) => Promise<boolean[]>;
export type BatchRunner = (prs: PollPr[]) => Promise<unknown>;

const CHUNK = 40;
const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const NAME = /^(?!\.{1,2}$)[A-Za-z0-9._-]{1,100}$/;
const FIRST_TICK_MS = 20_000;

/** One query, one alias per PR. Values travel as variables, never inside the query text. */
export function batchQuery(count: number) {
  const vars = Array.from({ length: count }, (_, i) => `$o${i}:String!,$n${i}:String!,$k${i}:Int!`).join(',');
  const body = Array.from({ length: count }, (_, i) => `p${i}:repository(owner:$o${i},name:$n${i}){pullRequest(number:$k${i}){state isDraft merged title baseRefName mergedAt mergeCommit{oid}}}`).join(' ');
  return `query(${vars}){${body} rateLimit{cost remaining}}`;
}

/** DAR-540: one query, one alias per merged PR: does main contain its merge commit? Values travel as variables. */
export function compareQuery(count: number) {
  const vars = Array.from({ length: count }, (_, i) => `$o${i}:String!,$n${i}:String!,$h${i}:String!`).join(',');
  const body = Array.from({ length: count }, (_, i) => `c${i}:repository(owner:$o${i},name:$n${i}){ref(qualifiedName:"refs/heads/main"){compare(headRef:$h${i}){status}}}`).join(' ');
  return `query(${vars}){${body}}`;
}

const PAGE = 100, PAGES = 3;
/** DAR-540: one query per page, one alias per PR: headlines of main's commits since the PR merged (read-only, variables only). */
export function scanQuery(count: number) {
  const vars = Array.from({ length: count }, (_, i) => `$o${i}:String!,$n${i}:String!,$s${i}:GitTimestamp!,$a${i}:String`).join(',');
  const body = Array.from({ length: count }, (_, i) => `s${i}:repository(owner:$o${i},name:$n${i}){ref(qualifiedName:"refs/heads/main"){target{... on Commit{history(first:${PAGE},since:$s${i},after:$a${i}){pageInfo{hasNextPage endCursor} nodes{messageHeadline}}}}}}`).join(' ');
  return `query(${vars}){${body}}`;
}
export const mentionsPr = (headline: string, n: number) => new RegExp(`^Merge pull request #${n}\\b|\\(#${n}\\)\\s*$`).test(headline);
async function ghScan(list: { owner: string; name: string; number: number; since: string }[]): Promise<boolean[]> {
  const found = list.map(() => false);
  let live = list.map((_, i) => i);
  const after = new Map<number, string>();
  for (let page = 0; page < PAGES && live.length; page++) {
    const args = ['api', 'graphql', '-f', 'query=' + scanQuery(live.length)];
    live.forEach((i, k) => { const p = list[i]!; args.push('-f', `o${k}=${p.owner}`, '-f', `n${k}=${p.name}`, '-f', `s${k}=${p.since}`); if (after.has(i)) args.push('-f', `a${k}=${after.get(i)}`); });
    const json = await ghGraphql(args) as { data?: Record<string, { ref?: { target?: { history?: { pageInfo?: { hasNextPage?: boolean; endCursor?: string }; nodes?: { messageHeadline?: unknown }[] } } } | null } | null> } | null;
    const next: number[] = [];
    live.forEach((i, k) => {
      const h = json?.data?.[`s${k}`]?.ref?.target?.history;
      if (!h) return;
      if ((h.nodes ?? []).some(n => typeof n.messageHeadline === 'string' && mentionsPr(n.messageHeadline, list[i]!.number))) { found[i] = true; return; }
      if (h.pageInfo?.hasNextPage && h.pageInfo.endCursor) { after.set(i, h.pageInfo.endCursor); next.push(i); }
    });
    live = next;
  }
  return found;
}
async function ghBatch(prs: PollPr[]): Promise<unknown> {
  const args = ['api', 'graphql', '-f', 'query=' + batchQuery(prs.length)];
  prs.forEach((p, i) => args.push('-f', `o${i}=${p.owner}`, '-f', `n${i}=${p.name}`, '-F', `k${i}=${p.number}`));
  return ghGraphql(args);
}
async function ghCompare(list: { owner: string; name: string; oid: string }[]): Promise<(string | null)[]> {
  const args = ['api', 'graphql', '-f', 'query=' + compareQuery(list.length)];
  list.forEach((p, i) => args.push('-f', `o${i}=${p.owner}`, '-f', `n${i}=${p.name}`, '-f', `h${i}=${p.oid}`));
  const json = await ghGraphql(args) as { data?: Record<string, { ref?: { compare?: { status?: unknown } } | null } | null> } | null;
  return list.map((_, i) => { const st = json?.data?.[`c${i}`]?.ref?.compare?.status; return typeof st === 'string' ? st : null; });
}
async function ghGraphql(args: string[]): Promise<unknown> {
  const { GH_TOKEN: _a, GITHUB_TOKEN: _b, ...env } = process.env;
  const proc = Bun.spawn([config.ghCli, ...args], { stdout: 'pipe', stderr: 'ignore', stdin: 'ignore', env: { ...env, GH_PROMPT_DISABLED: '1' } });
  const timer = setTimeout(() => proc.kill(), 30_000);
  try {
    const [out, code] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);
    // a PR gh cannot see makes gh exit 1 but still print the rest of the answer: use it when it parses
    let json: unknown = null;
    try { json = JSON.parse(out); } catch { /* handled below */ }
    if (code !== 0 && !(json as { data?: unknown } | null)?.data) throw new Error(`gh exited ${code}`);
    return json;
  } finally { clearTimeout(timer); }
}
let run: BatchRunner = ghBatch;
let compare: CompareRunner = ghCompare;
let scan: ScanRunner = ghScan;
// history scans are the costly half: at most SCAN_MAX per PR per process, one per SCAN_EVERY_MS (12 x 10 min = 2 h); the cheap compare runs every poll regardless
let scanPolicy = { everyMs: 10 * 60_000, max: 12 };
const scans = new Map<string, { n: number; at: number }>();
const PROD = new Set(['main', 'master']);
const OID = /^[0-9a-f]{7,40}$/;

export const factsOf = (pr: { state?: unknown; isDraft?: unknown; merged?: unknown; title?: unknown; baseRefName?: unknown; mergedAt?: unknown; mergeCommit?: unknown } | null | undefined): PrFacts | null => {
  if (!pr) return null;
  const state = pr.merged === true || pr.state === 'MERGED' ? 'merged' : pr.state === 'CLOSED' ? 'closed' : pr.state === 'OPEN' ? (pr.isDraft === true ? 'draft' : 'open') : null;
  if (!state) return null;
  const base = typeof (pr as { baseRefName?: unknown }).baseRefName === 'string' ? String((pr as { baseRefName: string }).baseRefName).slice(0, 100) : undefined;
  const oid = (pr as { mergeCommit?: { oid?: unknown } | null }).mergeCommit?.oid;
  return { state, title: typeof pr.title === 'string' ? pr.title.replace(/[\u0000-\u001f\u007f\s]+/g, ' ').trim().slice(0, 200) : '',
    ...(base ? { base } : {}), ...(typeof pr.mergedAt === 'string' && !Number.isNaN(Date.parse(pr.mergedAt)) ? { mergedAt: pr.mergedAt } : {}), ...(typeof oid === 'string' && OID.test(oid) ? { mergeOid: oid } : {}) };
};

export type PollStats = { prs: number; queries: number; changed: number; signalled: string[]; cost: number | null; error?: string };

/** One poll: batch the open PR sources of open items, write changes, then signal finished PR sets. */
export async function pollPrStates(): Promise<PollStats> {
  const stats: PollStats = { prs: 0, queries: 0, changed: 0, signalled: [], cost: null };
  const items = await InboxItems.find({ mergedInto: { $exists: false }, state: { $ne: 'done' }, 'sources.kind': 'github' }, { projection: { sources: 1 } }).toArray();
  const want = new Map<string, { pr: PollPr; ids: Set<string> }>();
  for (const item of items) for (const s of item.sources) {
    // DAR-540: a merged PR stays polled until its base is known and, for a non-main base, until main contains it
    if (s.kind !== 'github') continue;
    if (s.prState === 'closed' || (s.prState === 'merged' && !!s.base && (PROD.has(s.base) || s.inMain === true))) continue;
    const [owner, name] = s.repo.split('/');
    if (!owner || !name || !OWNER.test(owner) || !NAME.test(name) || !Number.isInteger(s.prNumber) || s.prNumber < 1) continue;
    const key = `${s.repo}#${s.prNumber}`;
    const entry = want.get(key) ?? { pr: { owner, name, number: s.prNumber }, ids: new Set<string>() };
    entry.ids.add(item._id);
    want.set(key, entry);
  }
  stats.prs = want.size;
  const facts = new Map<string, PrFacts>();
  const entries = [...want];
  for (let at = 0; at < entries.length; at += CHUNK) {
    const chunk = entries.slice(at, at + CHUNK);
    let raw: any;
    try { raw = await run(chunk.map(([, e]) => e.pr)); stats.queries++; } catch (e) { stats.error = String((e as Error)?.message || e); continue; }
    chunk.forEach(([key], i) => { const f = factsOf(raw?.data?.[`p${i}`]?.pullRequest); if (f) facts.set(key, f); });
    const cost = raw?.data?.rateLimit?.cost;
    if (typeof cost === 'number') stats.cost = (stats.cost ?? 0) + cost;
  }
  // DAR-540: for PRs merged into a non-main base, ask once per poll whether main contains the merge commit
  const merged = [...facts].filter(([, f]) => f.state === 'merged' && f.base && !PROD.has(f.base) && f.mergeOid);
  // true = in main, false = provably not (main is behind the merge), null = unknown (DIVERGED and the content fallback found nothing)
  const inMain = new Map<string, boolean | null>();
  const diverged: string[] = [];
  for (let at = 0; at < merged.length; at += CHUNK) {
    const chunk = merged.slice(at, at + CHUNK);
    try {
      const statuses = await compare(chunk.map(([key, f]) => { const pr = want.get(key)!.pr; return { owner: pr.owner, name: pr.name, oid: f.mergeOid! }; }));
      chunk.forEach(([key], i) => {
        const st = statuses[i];
        if (st === 'IDENTICAL' || st === 'BEHIND') inMain.set(key, true);
        else if (st === 'AHEAD') inMain.set(key, false);
        else if (st === 'DIVERGED') diverged.push(key);
      });
      stats.queries++;
    } catch (e) { stats.error = String((e as Error)?.message || e); }
  }
  // a stage->main release rewrites the commits, so compare reads DIVERGED forever: look for the PR number in main's history since it merged
  const due = diverged.filter(key => { const sc = scans.get(key); return facts.get(key)!.mergedAt && (!sc || (sc.n < scanPolicy.max && Date.now() - sc.at >= scanPolicy.everyMs)); });
  for (let at = 0; at < due.length; at += CHUNK) {
    const chunk = due.slice(at, at + CHUNK);
    try {
      const hits = await scan(chunk.map(key => { const pr = want.get(key)!.pr; return { ...pr, since: facts.get(key)!.mergedAt! }; }));
      chunk.forEach((key, i) => { const sc = scans.get(key) ?? { n: 0, at: 0 }; scans.set(key, { n: sc.n + 1, at: Date.now() }); inMain.set(key, hits[i] === true ? true : null); });
      stats.queries++;
    } catch (e) { stats.error = String((e as Error)?.message || e); }
  }
  for (const key of diverged) if (!inMain.has(key)) inMain.set(key, null);
  for (const [key, f] of facts) {
    const ids = want.get(key)!.ids;
    const released: string[] = [];
    await writeInbox(async () => {
      for (const id of ids) {
        const doc = await InboxItems.findOne({ _id: id }, { projection: { sources: 1 } });
        if (!doc) continue;
        let changed = false;
        const sources = doc.sources.map(s => {
          if (s.kind !== 'github' || `${s.repo}#${s.prNumber}` !== key) return s;
          const title = f.title || s.title;
          const base = f.base ?? s.base, mergeOid = f.mergeOid ?? s.mergeOid;
          const main = base && PROD.has(base) ? undefined : s.inMain === true ? true : inMain.has(key) ? inMain.get(key) : s.inMain;
          if (s.prState === f.state && s.title === title && s.base === base && s.mergeOid === mergeOid && s.inMain === main) return s;
          if (main === true && s.inMain !== true) released.push(id);
          changed = true;
          return { ...s, prState: f.state, ...(title ? { title } : {}), ...(base ? { base } : {}), ...(mergeOid ? { mergeOid } : {}), ...(main !== undefined ? { inMain: main as boolean } : {}) };
        });
        if (changed) { await InboxItems.updateOne({ _id: id }, { $set: { sources } }); stats.changed++; }
        // a PR reaching main is delivery news for the decision (DAR-540), raised once when it flips
        for (const r of released.splice(0)) await signalItem(r, 'event', `${key} is now in main (production)`);
      }
    });
  }
  stats.signalled = await signalFinishedPrs();
  return stats;
}

let lastError = '';
let polling = false;
/** Poll every config.prPollMs (60 s); 0 turns it off. Overlapping ticks are skipped. */
export function startPrPoll(log: (s: string) => void = console.log): () => void {
  if (!(config.prPollMs > 0)) { log('pr poll off: PR_POLL_MS is 0'); return () => {}; }
  const tick = async () => {
    if (polling) return;
    polling = true;
    try {
      const s = await pollPrStates();
      if (s.changed || s.signalled.length) log(`pr poll: ${s.prs} open PRs in ${s.queries} query, ${s.changed} state change(s), signalled ${s.signalled.map(i => i.slice(0, 8)).join(', ') || 'none'}`);
      if (s.error && s.error !== lastError) log(`pr poll: ${s.error}`);
      lastError = s.error ?? '';
    } catch (e) {
      const msg = String((e as Error)?.message || e);
      if (msg !== lastError) log(`pr poll failed: ${msg}`);
      lastError = msg;
    } finally { polling = false; }
  };
  const first = setTimeout(() => void tick(), FIRST_TICK_MS);
  const every = setInterval(() => void tick(), config.prPollMs);
  return () => { clearTimeout(first); clearInterval(every); };
}

export const __prPollTest = {
  setRunner(fn: BatchRunner | null) { run = fn ?? ghBatch; if (!fn) compare = ghCompare; },
  setCompareRunner(fn: CompareRunner | null) { compare = fn ?? ghCompare; },
  setScanRunner(fn: ScanRunner | null) { scan = fn ?? ghScan; if (!fn) { scans.clear(); scanPolicy = { everyMs: 10 * 60_000, max: 12 }; } },
  setScanPolicy(p: { everyMs: number; max: number }) { scanPolicy = p; },
};
