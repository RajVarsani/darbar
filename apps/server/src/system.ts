// DAR-425: the console's system status strip. Every check is bounded, runs in parallel and never throws.
import fs from 'node:fs';
import { Database } from 'bun:sqlite';
import { CtxWatch, CtxWatchEnrollments, Projects, config, db } from '@darbar/core';

export type Service = { name: string; ok: boolean; detail: string };
const PREFIX_RE = /^(\d{1,3})%(?: (handoff|safe|no-handoff))? · /;

const withTimeout = <T>(p: Promise<T>, ms: number): Promise<T> =>
  Promise.race([p, new Promise<never>((_, rej) => setTimeout(() => rej(new Error(`timed out after ${ms}ms`)), ms))]);

async function check(name: string, ms: number, fn: () => Promise<string>): Promise<Service> {
  try { return { name, ok: true, detail: await withTimeout(fn(), ms) }; }
  catch (e) { return { name, ok: false, detail: String((e as Error)?.message || e) }; }
}

const fmtAge = (s: number) => (s < 90 ? `${s}s` : s < 5400 ? `${Math.round(s / 60)}m` : `${Math.round(s / 3600)}h`);

function heartbeatAgeSec(file: string): number | null {
  try { return Math.max(0, Math.round((Date.now() - fs.statSync(file).mtimeMs) / 1000)); } catch { return null; }
}

function heartbeat(name: string, file: string, staleSec: number): Promise<Service> {
  return check(name, 1000, async () => {
    const age = heartbeatAgeSec(file);
    if (age === null) throw new Error('no heartbeat file');
    if (age > staleSec) throw new Error(`heartbeat stale ${fmtAge(age)} (limit ${fmtAge(staleSec)})`);
    return `heartbeat ${fmtAge(age)} ago`;
  });
}

export function parseLaunchd(out: string): string {
  const state = out.match(/^\s*state = (.+)$/m)?.[1] ?? 'unknown';
  const code = out.match(/last exit code = (.+?)\s*$/m)?.[1];
  const pid = out.match(/^\s*pid = (\d+)/m)?.[1];
  if (code !== undefined && code !== '0' && code !== '(never exited)') throw new Error(`last exit ${code}`);
  return `${state}${pid ? ` pid ${pid}` : ''}, last exit ${code ?? 'n/a'}`;
}

async function launchd(name: string): Promise<Service> {
  return check(name, 3000, async () => {
    const proc = Bun.spawn(['launchctl', 'print', `gui/${process.getuid?.() ?? 501}/${config.launchdLabelPrefix}-${name}`], { stdout: 'pipe', stderr: 'ignore' });
    const timer = setTimeout(() => proc.kill(), 2500);
    const out = await new Response(proc.stdout).text();
    clearTimeout(timer);
    if (await proc.exited !== 0) throw new Error('not loaded in launchd');
    return parseLaunchd(out);
  });
}

// The public board answers only through the tunnel; one slow zrok probe must not be repeated per poll.
// DAR-522: one failed probe (a zrok edge hiccup) is not an outage. The first failure keeps the tunnel up with the error as detail
// and is re-probed after ~10s; only a second failure in a row marks it down, with that last error as the detail.
let tunnelCache: { at: number; ttl: number; svc: Service } | null = null;
let tunnelFails = 0;
type Probe = { ok: true; detail: string } | { ok: false; detail: string; hiccup: boolean };
async function probeTunnel(): Promise<Probe> {
  // a missing setting or board is not a network hiccup: down at once, nothing to re-probe
  if (!config.zrokName) return { ok: false, detail: 'ZROK_NAME not set', hiccup: false };
  try {
    return await withTimeout((async (): Promise<Probe> => {
      // the proxy exposes only /p/, /api/p/ and /files/ publicly, so the root 403s: probe a real board, as watchdog.sh does
      const board = await Projects.findOne({ archivedAt: null }, { projection: { capId: 1 } });
      if (!board) return { ok: false, detail: 'no board to probe', hiccup: false };
      const r = await fetch(`https://${config.zrokName}.shares.zrok.io/p/${board.capId}`, { headers: { skip_zrok_interstitial: 'true' }, signal: AbortSignal.timeout(7500) });
      return r.ok ? { ok: true, detail: 'public url answers' } : { ok: false, detail: `public url answered ${r.status}`, hiccup: true };
    })(), 8000);
  } catch (e) { return { ok: false, detail: String((e as Error)?.message || e), hiccup: true }; }
}
async function tunnel(): Promise<Service> {
  if (tunnelCache && Date.now() - tunnelCache.at < tunnelCache.ttl) return tunnelCache.svc;
  const probe = await probeTunnel();
  tunnelFails = probe.ok || !probe.hiccup ? 0 : tunnelFails + 1;
  const pending = !probe.ok && probe.hiccup && tunnelFails < 2;
  const svc: Service = { name: 'tunnel', ok: probe.ok || pending, detail: pending ? `${probe.detail} (re-checking)` : probe.detail };
  tunnelCache = { at: Date.now(), ttl: pending ? 10_000 : 60_000, svc };
  return svc;
}
export const __systemTest = { reset() { tunnelCache = null; tunnelFails = 0; } };

const proxy = () => check('proxy', 2000, async () => {
  const r = await fetch(`http://127.0.0.1:${config.proxyPort}/`, { signal: AbortSignal.timeout(1800) });
  if (!r.ok) throw new Error(`answered ${r.status}`);
  return `answers on :${config.proxyPort}`;
});

const mongo = () => check('mongo', 2000, async () => { await db.command({ ping: 1 }); return 'ping ok'; });

export type CtxThread = { threadId: string; title: string | null; pct: number | null; phase: string; label: 'normal' | 'handoff' | 'safe' | 'no-handoff'; project: string | null; updatedAt: string | null };

function t3Titles(ids: string[]): Map<string, string> {
  const out = new Map<string, string>();
  if (!ids.length) return out;
  let t3: Database | null = null;
  try {
    t3 = new Database(config.t3StateDb, { readonly: true });
    const q = t3.query('SELECT title FROM orchestration_v2_projection_threads WHERE thread_id = ?');
    for (const id of ids) { const r = q.get(id) as { title: string } | null; if (r) out.set(id, r.title); }
  } catch { /* T3 db unreadable: threads show without titles */ }
  finally { t3?.close(); }
  return out;
}

export async function ctxThreads(): Promise<CtxThread[]> {
  try {
    const [enrolled, projects, states] = await Promise.all([
      CtxWatchEnrollments.find({}).toArray(),
      Projects.find({ archivedAt: null }, { projection: { prefix: 1, t3ThreadId: 1 } }).toArray(),
      CtxWatch.find({ optOut: { $ne: true } }).toArray(),
    ]);
    const byProject = new Map(projects.filter((p) => p.t3ThreadId).map((p) => [p.t3ThreadId!, p.prefix]));
    const stateOf = new Map(states.map((s) => [s.threadId, s]));
    const ids = [...new Set([...enrolled.map((e) => e._id), ...byProject.keys()])].filter((id) => !stateOf.get(id)?.stripped && stateOf.has(id));
    const titles = t3Titles(ids);
    return ids.map((threadId) => {
      const st = stateOf.get(threadId)!;
      const raw = titles.get(threadId) ?? null;
      const m = raw?.match(PREFIX_RE);
      const pct = st.lastPct ?? (m ? Number(m[1]) : st.lastBucket ?? null);
      return {
        threadId,
        title: raw ? raw.replace(PREFIX_RE, '') : null,
        pct: pct === null ? null : Math.round(pct),
        phase: st.phase,
        label: (m?.[2] as CtxThread['label'] | undefined) ?? 'normal',
        project: byProject.get(threadId) ?? null,
        updatedAt: st.updatedAt ? new Date(st.updatedAt).toISOString() : null,
      };
    }).sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''));
  } catch { return []; }
}

export async function systemStatus() {
  const [services, threads] = await Promise.all([
    Promise.all([
      check('server', 100, async () => `up ${fmtAge(Math.round(process.uptime()))}`),
      mongo(),
      heartbeat('gabbar', config.gabbarHeartbeatPath, config.gabbarStaleSec),
      heartbeat('ctxwatch', config.ctxwatchHeartbeatPath, config.ctxwatchStaleSec),
      proxy(),
      tunnel(),
      launchd('watchdog'),
      launchd('backup'),
    ]),
    withTimeout(ctxThreads(), 3000).catch(() => [] as CtxThread[]), // mongo down must not hold the strip for the driver's 30s
  ]);
  return { at: new Date().toISOString(), services, ctxwatch: { heartbeatAgeSec: heartbeatAgeSec(config.ctxwatchHeartbeatPath), threads } };
}
