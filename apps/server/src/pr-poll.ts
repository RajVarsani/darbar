import { config, InboxItems } from '@darbar/core';
import { writeInbox } from './inbox-items';
import { signalFinishedPrs } from './item-autoclose';

// DAR-528/534: a merged PR reaches the central item decision within a minute as a signal. Every PR source of an open item that is not yet merged or closed is
// polled in batched GraphQL queries (one alias per PR, 40 per query) under gh's own login, separate from the triage cycle's
// gh budget. Only a change is written; finished PR sets are signalled right after. Nothing is posted anywhere; no token in code or logs.

export type PollPr = { owner: string; name: string; number: number };
export type PrFacts = { state: 'open' | 'draft' | 'merged' | 'closed'; title: string };
export type BatchRunner = (prs: PollPr[]) => Promise<unknown>;

const CHUNK = 40;
const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const NAME = /^(?!\.{1,2}$)[A-Za-z0-9._-]{1,100}$/;
const FIRST_TICK_MS = 20_000;

/** One query, one alias per PR. Values travel as variables, never inside the query text. */
export function batchQuery(count: number) {
  const vars = Array.from({ length: count }, (_, i) => `$o${i}:String!,$n${i}:String!,$k${i}:Int!`).join(',');
  const body = Array.from({ length: count }, (_, i) => `p${i}:repository(owner:$o${i},name:$n${i}){pullRequest(number:$k${i}){state isDraft merged title}}`).join(' ');
  return `query(${vars}){${body} rateLimit{cost remaining}}`;
}

async function ghBatch(prs: PollPr[]): Promise<unknown> {
  const { GH_TOKEN: _a, GITHUB_TOKEN: _b, ...env } = process.env;
  const args = ['api', 'graphql', '-f', 'query=' + batchQuery(prs.length)];
  prs.forEach((p, i) => args.push('-f', `o${i}=${p.owner}`, '-f', `n${i}=${p.name}`, '-F', `k${i}=${p.number}`));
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

export const factsOf = (pr: { state?: unknown; isDraft?: unknown; merged?: unknown; title?: unknown } | null | undefined): PrFacts | null => {
  if (!pr) return null;
  const state = pr.merged === true || pr.state === 'MERGED' ? 'merged' : pr.state === 'CLOSED' ? 'closed' : pr.state === 'OPEN' ? (pr.isDraft === true ? 'draft' : 'open') : null;
  return state ? { state, title: typeof pr.title === 'string' ? pr.title.replace(/[\u0000-\u001f\u007f\s]+/g, ' ').trim().slice(0, 200) : '' } : null;
};

export type PollStats = { prs: number; queries: number; changed: number; signalled: string[]; cost: number | null; error?: string };

/** One poll: batch the open PR sources of open items, write changes, then signal finished PR sets. */
export async function pollPrStates(): Promise<PollStats> {
  const stats: PollStats = { prs: 0, queries: 0, changed: 0, signalled: [], cost: null };
  const items = await InboxItems.find({ mergedInto: { $exists: false }, state: { $ne: 'done' }, 'sources.kind': 'github' }, { projection: { sources: 1 } }).toArray();
  const want = new Map<string, { pr: PollPr; ids: Set<string> }>();
  for (const item of items) for (const s of item.sources) {
    if (s.kind !== 'github' || s.prState === 'merged' || s.prState === 'closed') continue;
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
  for (const [key, f] of facts) {
    const ids = want.get(key)!.ids;
    await writeInbox(async () => {
      for (const id of ids) {
        const doc = await InboxItems.findOne({ _id: id }, { projection: { sources: 1 } });
        if (!doc) continue;
        let changed = false;
        const sources = doc.sources.map(s => {
          if (s.kind !== 'github' || `${s.repo}#${s.prNumber}` !== key) return s;
          const title = f.title || s.title;
          if (s.prState === f.state && s.title === title) return s;
          changed = true;
          return { ...s, prState: f.state, ...(title ? { title } : {}) };
        });
        if (changed) { await InboxItems.updateOne({ _id: id }, { $set: { sources } }); stats.changed++; }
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

export const __prPollTest = { setRunner(fn: BatchRunner | null) { run = fn ?? ghBatch; } };
