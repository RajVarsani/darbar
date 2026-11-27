// DAR-436: private Slack inbox. Read-only against Slack: history/replies/list/info only, never a
// post, a mark or a reaction. One sequential sync loop under a sliding-window call ceiling.
import { randomUUID } from 'node:crypto';
import { config, SlackThreads, SlackInboxCursors, SlackInboxMeta, Events, Projects, Tasks } from '@darbar/core';
import type { SlackChannelKind, SlackInboxCursor, SlackInboxMessage, SlackInboxReaction, SlackInboxReason, SlackInboxState, SlackInboxTriage, SlackInboxVia, SlackThreadDoc, Task } from '@darbar/core';
import { triagePass, triageStats, triageWarnings, validTriage } from './slack-triage';
import { configureForward, ensureCutoff, feedbackBody, forwardPass, forwardStats, forwardTicket, forwardWarnings, pickProject, routeCtx } from './slack-forward';
import { retainDmHistory } from './slack-dm-items';
import { dmTaskEvidence, workItemEvidence } from './slack-work-item';

// ---------- pure derived state (unit-tested) ----------
const tsNum = (ts: string | null | undefined) => (ts ? Number(ts) : 0);

// manual done/reopen win until a newer message; then triage; untriaged falls back to who spoke last
export function ticketState(t: Pick<SlackThreadDoc, 'messages' | 'lastTs' | 'closedAtTs'> & { reopenedAtTs?: string | null; triage?: SlackInboxTriage | null }): SlackInboxState {
  if (t.closedAtTs && tsNum(t.closedAtTs) >= tsNum(t.lastTs)) return 'done';
  if (t.reopenedAtTs && tsNum(t.reopenedAtTs) >= tsNum(t.lastTs)) return 'needs_reply';
  const tr = validTriage(t);
  if (tr) return tr.verdict === 'no_action' ? 'done' : tr.verdict;
  const last = t.messages[t.messages.length - 1];
  return last && last.via === null ? 'needs_reply' : 'waiting';
}

// ---------- status ----------
type KindCount = { total: number; scanned: number; hot: number };
export type SlackInboxStatus = {
  enabled: boolean;
  lastSyncAt: string | null;
  lastError: string | null;
  searchEnabled: boolean;
  teamId: string | null;
  windowDays: number;
  counts: Record<SlackChannelKind, KindCount>;
  backfillComplete: boolean;
  searchBackfilled: boolean;
  callsLastCycle: number;
  callsPerMin: number;
  warnings: string[];
  triage: typeof triageStats & { model: string; modelOn: boolean };
  forwarding: typeof forwardStats & { enabled: boolean; defaultProject: string };
};
const zero = (): KindCount => ({ total: 0, scanned: 0, hot: 0 });
const status: SlackInboxStatus = {
  enabled: false, lastSyncAt: null, lastError: null, searchEnabled: false, teamId: null,
  windowDays: config.slackInboxBackfillDays,
  counts: { im: zero(), mpim: zero(), channel: zero(), group: zero() },
  backfillComplete: false, searchBackfilled: false, callsLastCycle: 0, callsPerMin: config.slackInboxCallsPerMin, warnings: [],
  triage: { ...triageStats, model: config.slackInboxTriageModel, modelOn: false },
  forwarding: { ...forwardStats, enabled: config.slackInboxForward, defaultProject: config.slackInboxDefaultProject },
};
// sticky: stay until the thing that raised them succeeds; cycle: rebuilt every cycle
const stickyWarnings = new Map<string, string>();
const cycleWarnings = new Map<string, string>();
export const slackInboxStatus = (): SlackInboxStatus => ({
  ...status, enabled: !!config.slackUserToken, warnings: [...stickyWarnings.values(), ...cycleWarnings.values(), ...triageWarnings.values(), ...forwardWarnings.values()],
  triage: { ...structuredClone(triageStats), model: config.slackInboxTriageModel, modelOn: !!config.anthropicApiKey },
  forwarding: { ...structuredClone(forwardStats), enabled: config.slackInboxForward, defaultProject: config.slackInboxDefaultProject },
});
const errMsg = (e: unknown) => String(e instanceof Error ? e.message : e);

// api.ts owns the by-slack feedback query; handed in so it is not duplicated here
type FeedbackHit = { shortId: string; projectPrefix: string | null } | null;
let feedbackBySlack: (channel: string, ts: string) => Promise<FeedbackHit> = async () => null;
let fileInboxFeedback: Parameters<typeof configureForward>[0]['fileFeedback'];
let trackedThreads: (since: Date) => Promise<{ channel: string; ts: string }[]> = async () => [];
// partial: tests swap the lookups without unwiring the filing path api.ts hands in
export function configureSlackInbox(hooks: { feedbackBySlack?: typeof feedbackBySlack; trackedThreads?: typeof trackedThreads } & Parameters<typeof configureForward>[0]) {
  if (hooks.feedbackBySlack) feedbackBySlack = hooks.feedbackBySlack;
  if (hooks.trackedThreads) trackedThreads = hooks.trackedThreads;
  if (hooks.fileFeedback) fileInboxFeedback = hooks.fileFeedback;
  configureForward(hooks);
}

// ---------- Slack client: sliding-window ceiling, 429 Retry-After ----------
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const callLog: number[] = [];
let callCount = 0;
async function slot() {
  for (;;) {
    const now = Date.now();
    while (callLog.length && now - callLog[0]! >= 60_000) callLog.shift();
    if (callLog.length < config.slackInboxCallsPerMin) { callLog.push(now); callCount++; return; }
    await sleep(60_000 - (now - callLog[0]!) + 50);
  }
}
type SlackJson = Record<string, any>;
async function slack(token: string, method: string, params: Record<string, string>): Promise<{ j: SlackJson; headers: Headers }> {
  for (let attempt = 0; attempt < 3; attempt++) {
    await slot();
    const r = await fetch(`${config.slackApiBase}/${method}?${new URLSearchParams(params)}`, {
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(20_000),
    });
    if (r.status === 429) {
      await sleep((Number(r.headers.get('retry-after')) || 30) * 1000);
      continue;
    }
    const j = (await r.json().catch(() => ({ ok: false, error: `http ${r.status}` }))) as SlackJson;
    if (!j.ok) throw new Error(`${method}: ${j.error ?? 'unknown error'}`);
    return { j, headers: r.headers };
  }
  throw new Error(`${method}: still rate limited after retries`);
}
const user = (method: string, params: Record<string, string> = {}) => slack(config.slackUserToken, method, params).then((r) => r.j);
const bot = (method: string, params: Record<string, string> = {}) => slack(config.slackBotToken, method, params).then((r) => r.j);

// calls left in this cycle; paging stops at it and the unread rest carries over to the next cycle
let cycleStart = 0;
let cycleBudget = Infinity;
const cycleLeft = () => cycleBudget - (callCount - cycleStart);
const refreshedThisCycle = new Set<string>();
function beginCycle(budget: number) {
  cycleStart = callCount;
  cycleBudget = budget;
  refreshedThisCycle.clear();
  cycleWarnings.clear();
}

// next page cursor, or '' at the end; a cursor Slack already gave ends the walk instead of looping
function nextCursor(j: SlackJson, seen: Set<string>, what: string): string {
  const c: string = j.has_more === false ? '' : j.response_metadata?.next_cursor ?? '';
  if (!c) return '';
  if (seen.has(c)) { cycleWarnings.set(`cursor:${what}`, `${what} repeated a page cursor; paging stopped early`); return ''; }
  seen.add(c);
  return c;
}

// ---------- identity + names ----------
let ownerId = '';
let ownerHandle = '';
let botUserId = '';
const names = new Map<string, string>();
const NAME_CAP = 5000; // oldest insertion evicted past this
let namesLoadedAt = 0;
let namesTriedAt = 0;
export const nameOf = (id: string) => names.get(id) ?? null;
function remember(id: string, n: string) {
  names.delete(id);
  names.set(id, n);
  if (names.size > NAME_CAP) names.delete(names.keys().next().value!);
}

async function loadNames() {
  if (!config.slackBotToken) return;
  const fresh: [string, string][] = [];
  const seen = new Set<string>();
  let cursor = '';
  do {
    const j = await bot('users.list', { limit: '200', ...(cursor ? { cursor } : {}) });
    for (const m of j.members ?? []) fresh.push([m.id, m.profile?.display_name || m.real_name || m.name || m.id]);
    cursor = nextCursor(j, seen, 'users.list');
  } while (cursor);
  names.clear(); // a full directory replaces the cache, so departed users drop out
  for (const [id, n] of fresh) remember(id, n);
  namesLoadedAt = Date.now();
}
async function resolveName(id: string): Promise<string> {
  const hit = names.get(id);
  if (hit) return hit;
  if (!config.slackBotToken) return id;
  try {
    const j = await bot('users.info', { user: id });
    const n = j.user?.profile?.display_name || j.user?.real_name || j.user?.name || id;
    remember(id, n);
    return n;
  } catch {
    remember(id, id); // do not retry an unresolvable id every cycle
    return id;
  }
}

// ---------- message shaping ----------
const KEEP_SUBTYPES = new Set([undefined, 'bot_message', 'thread_broadcast', 'file_share', 'me_message']);
const KEEP = 30;
const owned = (u: string | null): SlackInboxVia => (u && u === ownerId ? 'raj' : u && botUserId && u === botUserId ? 'gabbar' : null);
const mentionsOwner = (text: string) => !!ownerId && text.includes(`<@${ownerId}>`);

const reactionsOf = (m: SlackJson): SlackInboxReaction[] =>
  (Array.isArray(m.reactions) ? m.reactions : []).filter((r: SlackJson) => r?.name).map((r: SlackJson) => ({ name: String(r.name), users: (Array.isArray(r.users) ? r.users : []).map(String) }));

async function shape(m: SlackJson): Promise<SlackInboxMessage> {
  const u: string | null = m.user ?? null;
  const userName = u ? await resolveName(u) : m.bot_profile?.name || m.username || 'bot';
  const files = (m.files ?? []).map((f: SlackJson) => `[file: ${f.name ?? f.title ?? 'attachment'}]`).join(' ');
  const text = String(m.text ?? '').trim() || files || (m.attachments?.[0]?.fallback ?? '');
  const reactions = reactionsOf(m);
  const bot = !!m.bot_id || m.subtype === 'bot_message';
  return { ts: String(m.ts), user: u, userName, text, via: owned(u), ...(reactions.length ? { reactions } : {}), ...(bot ? { bot } : {}) };
}

// reactions change without a new message: refresh them on the stored copies (in place), and say
// whether the newest one changed, since that is what triage reads
function applyReactions(prev: SlackThreadDoc, raw: SlackJson[]): { changed: boolean; lastChanged: boolean } {
  const byTs = new Map(raw.map((m) => [String(m.ts), m]));
  let changed = false, lastChanged = false;
  prev.messages = prev.messages.map((m, i) => {
    const r = byTs.get(m.ts);
    if (!r) return m;
    const next = reactionsOf(r);
    if (JSON.stringify(next) === JSON.stringify(m.reactions ?? [])) return m;
    changed = true;
    if (i === prev.messages.length - 1) lastChanged = true;
    const { reactions: _old, ...rest } = m;
    return next.length ? { ...rest, reactions: next } : rest;
  });
  return { changed, lastChanged };
}
async function saveReactions(prev: SlackThreadDoc, rx: { changed: boolean; lastChanged: boolean }) {
  if (!rx.changed) return;
  await SlackThreads.updateOne({ _id: prev._id, lastTs: prev.lastTs }, { $set: { messages: prev.messages, ...(rx.lastChanged ? { triage: null } : {}) } });
}
const keep = (m: SlackJson) => KEEP_SUBTYPES.has(m.subtype);

function summarise(msgs: SlackInboxMessage[]) {
  let lastInboundTs: string | null = null, lastOutboundTs: string | null = null;
  for (const m of msgs) {
    if (m.via) lastOutboundTs = m.ts; else lastInboundTs = m.ts;
  }
  const seen = new Map<string, string>();
  for (const m of msgs) if (m.user && m.user !== ownerId && !seen.has(m.user)) seen.set(m.user, m.userName);
  return { lastInboundTs, lastOutboundTs, participants: [...seen].map(([id, name]) => ({ id, name })) };
}

// ---------- ticket writes ----------
type Conv = { id: string; kind: SlackChannelKind; name: string };
const isDm = (k: SlackChannelKind) => k === 'im' || k === 'mpim';
const windowStart = () => Date.now() / 1000 - config.slackInboxBackfillDays * 86_400;
const tsStr = (sec: number) => sec.toFixed(6);

// cut at a word boundary, never inside a <…> token, and say it was cut
export function clip(s: string, n = 300): string {
  if (s.length <= n) return s;
  let cut = s.slice(0, n);
  const open = cut.lastIndexOf('<');
  if (open > cut.lastIndexOf('>')) cut = cut.slice(0, open);
  return `${cut.replace(/\s+\S*$/, '').trimEnd() || cut}…`;
}

type WriteOpts = { count?: number; title?: string; checkedAt?: Date; dmHistory?: SlackInboxMessage[]; dmHistoryBefore?: string | null };
async function writeTicket(conv: Conv, threadTs: string | null, all: SlackInboxMessage[], baseReason: SlackInboxReason, existing: SlackThreadDoc | null, opts: WriteOpts = {}) {
  if (!all.length) return;
  all.sort((a, b) => tsNum(a.ts) - tsNum(b.ts));
  const last = all[all.length - 1]!;
  if (tsNum(last.ts) < windowStart() && !existing) return;
  const messages = all.slice(-KEEP);
  const fb = threadTs ? await feedbackBySlack(conv.id, threadTs) : null;
  const reason: SlackInboxReason = fb ? 'tracked' : baseReason;
  const now = new Date();
  // project, projectSource, taskRef and done are never in this $set: a PATCH landing mid-sync keeps them
  const set: Partial<SlackThreadDoc> = {
    channel: conv.id, channelKind: conv.kind, channelName: conv.name, threadTs,
    title: clip(opts.title ?? existing?.title ?? (threadTs ? all[0]! : messages[0]!).text),
    messages, messageCount: Math.max(opts.count ?? all.length, messages.length),
    lastTs: last.ts, reason, feedbackRef: fb?.shortId ?? existing?.feedbackRef ?? null,
    checkedAt: opts.checkedAt ?? now, updatedAt: now, ...summarise(messages),
    ...(opts.dmHistory ? { dmHistory: opts.dmHistory, dmHistoryBefore: opts.dmHistoryBefore } : {}),
  };
  const id = `${conv.id}:${threadTs ?? 'dm'}`;
  await SlackThreads.updateOne(
    { _id: id },
    { $set: set, $unset: { gone: '' }, $setOnInsert: { closedAtTs: null, closedAt: null, taskRef: null, project: null, projectSource: null, createdAt: now } },
    { upsert: true },
  );
  // feedback attribution only where nobody chose by hand; the filter decides, not the stale read above
  if (fb?.projectPrefix) {
    await SlackThreads.updateOne({ _id: id, projectSource: { $ne: 'manual' } }, { $set: { project: fb.projectPrefix, projectSource: 'feedback' } });
  }
}

// replies after `after` (the whole thread when null), paged to the end or until the cycle budget runs out
async function fetchReplies(channel: string, ts: string, after: string | null): Promise<{ msgs: SlackJson[]; complete: boolean }> {
  const msgs: SlackJson[] = [];
  const seen = new Set<string>();
  let cursor = '';
  for (let page = 0; ; page++) {
    if (page > 0 && cycleLeft() <= 0) return { msgs, complete: false };
    // inclusive: the last known message comes back too, carrying its current reactions
    const j = await user('conversations.replies', { channel, ts, limit: '200', ...(after ? { oldest: after, inclusive: 'true' } : {}), ...(cursor ? { cursor } : {}) });
    msgs.push(...(j.messages ?? []));
    cursor = nextCursor(j, seen, 'conversations.replies');
    if (!cursor) return { msgs, complete: true };
  }
}

function channelReason(conv: Conv, msgs: SlackJson[]): SlackInboxReason | null {
  const users = new Set<string>();
  for (const m of msgs) { if (m.user) users.add(m.user); for (const u of m.reply_users ?? []) users.add(u); }
  const mention = msgs.some((m) => mentionsOwner(String(m.text ?? '')));
  if (conv.id === config.gabbarPRReviewChannelId) return users.has(ownerId) || (botUserId && users.has(botUserId)) || mention ? 'pr_review' : null;
  if (mention && msgs[0]?.user !== ownerId) return 'mention';
  if (users.has(ownerId)) return 'participant';
  return null;
}

// Slack errors that will not heal by retrying the same thread
const GONE = /thread_not_found|message_not_found|channel_not_found|not_in_channel|is_archived|access_denied|missing_scope/;
const goneIds = new Set<string>();

async function refreshThread(conv: Conv, threadTs: string, existing: SlackThreadDoc | null, forced?: SlackInboxReason, fallback?: SlackInboxReason) {
  const id = `${conv.id}:${threadTs}`;
  if (refreshedThisCycle.has(id) || goneIds.has(id)) return;
  refreshedThisCycle.add(id);
  let got: Awaited<ReturnType<typeof fetchReplies>>;
  try {
    got = await fetchReplies(conv.id, threadTs, existing?.lastTs ?? null);
  } catch (e) {
    if (!GONE.test(errMsg(e))) throw e;
    goneIds.add(id); // parked so the threads behind it keep refreshing
    if (existing) await SlackThreads.updateOne({ _id: id }, { $set: { gone: true, checkedAt: new Date() } });
    return;
  }
  const checkedAt = got.complete ? new Date() : new Date(0); // unfinished: first in the next rotation
  const parent = got.msgs.find((m) => String(m.ts) === threadTs && keep(m)) ?? null;
  const after = tsNum(existing?.lastTs);
  const raw = got.msgs.filter((m) => keep(m) && (!existing || tsNum(m.ts) > after));
  const rx = existing ? applyReactions(existing, got.msgs) : null;
  if (!raw.length) {
    if (existing) { await saveReactions(existing, rx!); await SlackThreads.updateOne({ _id: id }, { $set: { checkedAt } }); }
    return;
  }
  const forReason = parent && !raw.includes(parent) ? [parent, ...raw] : raw;
  const reason = forced ?? (isDm(conv.kind) ? 'dm' : channelReason(conv, forReason)) ?? existing?.reason ?? fallback ?? null;
  if (!reason) return;
  const fresh = await Promise.all(raw.map(shape));
  const known = new Set((existing?.messages ?? []).map((m) => m.ts));
  const added = fresh.filter((m) => !known.has(m.ts));
  const merged = [...(existing?.messages ?? []), ...added];
  const count = parent?.reply_count !== undefined
    ? Number(parent.reply_count) + 1
    : (existing?.messageCount ?? 0) + added.length;
  await writeTicket(conv, threadTs, merged, reason, existing, { count, title: parent ? String((await shape(parent)).text) : undefined, checkedAt });
}

// ---------- conversation polling ----------
// A pass reads history newest-first from the floor. The top-level watermark (latestTs) moves only
// when a pass finishes, and only to top-level timestamps it read; a capped pass resumes below the
// oldest message it reached, so nothing between the old watermark and that point is skipped.
const CHANNEL_LOOKBACK_DAYS = 3; // re-read recent parents so a later reply by the owner is noticed
async function pollConversation(c: SlackInboxCursor) {
  const conv: Conv = { id: c._id, kind: c.kind, name: c.name };
  const ws = windowStart();
  const floor = isDm(c.kind)
    ? Math.max(ws, tsNum(c.latestTs))
    : c.scanned ? Math.max(ws, Date.now() / 1000 - CHANNEL_LOOKBACK_DAYS * 86_400) : ws;
  const raw: SlackJson[] = [];
  const seen = new Set<string>();
  let cursor = '';
  let done = false;
  for (let page = 0; page < (c.scanned ? 2 : 3); page++) {
    if (page > 0 && cycleLeft() <= 0) break;
    const j = await user('conversations.history', {
      channel: c._id, oldest: tsStr(floor), limit: '200', ...(c.passFloor ? { latest: c.passFloor } : isDm(c.kind) ? { inclusive: 'true' } : {}), ...(cursor ? { cursor } : {}),
    });
    raw.push(...(j.messages ?? []));
    cursor = nextCursor(j, seen, 'conversations.history');
    if (!cursor) { done = true; break; }
  }
  const readTs = raw.map((m) => tsNum(m.ts)).filter((n) => n > 0);
  const top = Math.max(tsNum(c.passTop), ...readTs, 0);
  const kept = raw.filter((m) => keep(m) && tsNum(m.ts) > (isDm(c.kind) ? tsNum(c.latestTs) : 0));
  const parents = kept.filter((m) => !m.thread_ts || m.thread_ts === m.ts);
  const ids = [`${c._id}:dm`, ...parents.map((m) => `${c._id}:${m.ts}`)];
  const existing = new Map((await SlackThreads.find({ _id: { $in: ids } }).toArray()).map((t) => [t._id, t]));

  if (isDm(c.kind)) {
    const prev = existing.get(`${c._id}:dm`) ?? null;
    const rx = prev ? applyReactions(prev, raw) : null;
    const fresh = await Promise.all(parents.map(shape));
    const known = new Set((prev?.messages ?? []).map((m) => m.ts));
    const added = fresh.filter((m) => !known.has(m.ts));
    const hidden = (prev?.messageCount ?? 0) - (prev?.messages.length ?? 0);
    const all = [...(prev?.messages ?? []), ...added];
    const history = new Map((prev?.dmHistory ?? []).map(m => [m.ts, m]));
    for (const m of all) history.set(m.ts, { ...m, text: clip(m.text, 4000) });
    let before = prev?.dmHistoryBefore;
    if (before === undefined) before = hidden > 0 ? prev?.messages[0]?.ts ?? null : null;
    // Recover the part of an older stored DM that was discarded by the 30-message preview.
    if (before && done && cycleLeft() > 0) {
      const j = await user('conversations.history', { channel: c._id, oldest: tsStr(ws), latest: before, limit: '200' });
      const older: SlackJson[] = j.messages ?? [];
      for (const m of await Promise.all(older.filter(m => keep(m) && (!m.thread_ts || m.thread_ts === m.ts)).map(shape))) {
        history.set(m.ts, { ...m, text: clip(m.text, 4000) });
      }
      const oldest = Math.min(...older.map(m => tsNum(m.ts)).filter(n => n > 0));
      before = j.response_metadata?.next_cursor && oldest > ws && oldest < Number(before) ? tsStr(oldest) : null;
    }
    const dmHistory = retainDmHistory([...history.values()], prev?.dmThrough ?? tsStr(ws), tsStr(ws));
    if (added.length) await writeTicket(conv, null, all, 'dm', prev, { count: all.length + hidden, dmHistory, dmHistoryBefore: before });
    else if (prev) {
      if (rx) await saveReactions(prev, rx);
      if (prev.dmHistoryBefore !== before || rx?.changed) {
        await SlackThreads.updateOne({ _id: prev._id, lastTs: prev.lastTs }, { $set: { dmHistory, dmHistoryBefore: before } });
      }
    }
  }
  for (const m of parents) {
    const prev = existing.get(`${c._id}:${m.ts}`) ?? null;
    const replies = Number(m.reply_count ?? 0);
    if (isDm(c.kind)) {
      if (replies && (!prev || tsNum(m.latest_reply) > tsNum(prev.lastTs))) await refreshThread(conv, m.ts, prev, 'dm');
      continue;
    }
    if (!channelReason(conv, [m]) && !prev) continue;
    if (replies && (!prev || tsNum(m.latest_reply) > tsNum(prev.lastTs))) await refreshThread(conv, m.ts, prev);
    else if (!replies && !prev) await writeTicket(conv, m.ts, [await shape(m)], channelReason(conv, [m])!, null);
  }
  const set: Partial<SlackInboxCursor> = done
    ? { latestTs: Math.max(top, tsNum(c.latestTs)) ? tsStr(Math.max(top, tsNum(c.latestTs))) : c.latestTs, passFloor: null, passTop: null, scanned: true, lastPolledAt: new Date() }
    : { passFloor: readTs.length ? tsStr(Math.min(...readTs)) : c.passFloor ?? null, passTop: top ? tsStr(top) : null, lastPolledAt: new Date() };
  await SlackInboxCursors.updateOne({ _id: c._id }, { $set: set });
}

// ---------- conversation list ----------
const LIST_TTL_MS = 30 * 60_000;
let listedAt = 0;
const KIND_OF: Record<string, SlackChannelKind> = { im: 'im', mpim: 'mpim', public_channel: 'channel', private_channel: 'group' };

function mpimName(raw: string) {
  const people = raw.replace(/^mpdm-/, '').replace(/-\d+$/, '').split('--').filter((h) => h && h !== ownerHandle);
  return people.join(', ') || raw;
}

async function refreshConversations() {
  const seen = new Set<string>();
  for (const type of Object.keys(KIND_OF)) {
    const pageSeen = new Set<string>();
    let cursor = '';
    do {
      const j = await user('users.conversations', { types: type, limit: '200', exclude_archived: 'true', ...(cursor ? { cursor } : {}) });
      for (const ch of j.channels ?? []) {
        const kind = KIND_OF[type]!;
        const dmUser: string | null = kind === 'im' ? ch.user ?? null : null;
        const name = kind === 'im' ? (dmUser ? await resolveName(dmUser) : ch.id) : kind === 'mpim' ? mpimName(ch.name ?? ch.id) : `#${ch.name ?? ch.id}`;
        seen.add(ch.id);
        await SlackInboxCursors.updateOne(
          { _id: ch.id },
          { $set: { kind, name, dmUser, member: true }, $setOnInsert: { latestTs: null, lastPolledAt: null, scanned: false } },
          { upsert: true },
        );
      }
      cursor = nextCursor(j, pageSeen, 'users.conversations');
    } while (cursor);
  }
  await SlackInboxCursors.updateMany({ _id: { $nin: [...seen] } }, { $set: { member: false } });
  listedAt = Date.now();
}

// ---------- search discovery (only when the token carries search:read) ----------
// Per query: an ascending paged walk (page numbers stay stable as new messages land at the end) over
// the window, then descending incremental reads that stop at the high-water ts. When more is new
// than those pages hold, the query drops back to an ascending walk from the watermark (`after`), so
// the watermark only ever moves over hits that were handled.
type SearchCursor = { page: number; backfilled: boolean; high: number; after?: number };
type Hit = { channel: SlackJson; threadTs: string; tsRaw: string; ts: number; reason: SlackInboxReason };
const SEARCH_PAGES_PER_CYCLE = 3;
const searchDay = (sec: number) => new Date((sec - 86_400) * 1000).toISOString().slice(0, 10);
const searchQueries = (): { key: string; q: string; reason: SlackInboxReason }[] => [
  { key: 'from', q: 'from:me', reason: 'participant' },
  { key: 'to', q: 'to:me', reason: 'dm' },
  { key: 'mention', q: `<@${ownerId}>`, reason: 'mention' },
];
const searchCursorsState = { backfilled: false };

function toHit(m: SlackJson, reason: SlackInboxReason): Hit | null {
  if (!m.channel?.id || !m.ts) return null;
  let threadTs: string | null = null;
  try { threadTs = new URL(m.permalink).searchParams.get('thread_ts'); } catch {}
  return { channel: m.channel, threadTs: threadTs ?? m.ts, tsRaw: String(m.ts), ts: tsNum(m.ts), reason };
}
const hitKind = (c: SlackJson): SlackChannelKind => (c.is_im ? 'im' : c.is_mpim ? 'mpim' : c.is_private ? 'group' : 'channel');

// returns false when the budget ran out before every hit was handled
async function handleHits(hits: Hit[], budgetLeft: () => number, dmDue: Map<string, number>): Promise<boolean> {
  for (const h of hits) {
    const kind = hitKind(h.channel);
    const inThread = h.threadTs !== h.tsRaw;
    // DM streams are polled; a DM thread reply is not in history, so it is fetched here
    if (isDm(kind) && !inThread) { dmDue.set(h.channel.id, Math.max(dmDue.get(h.channel.id) ?? 0, h.ts)); continue; }
    if (budgetLeft() <= 0) return false;
    const prev = await SlackThreads.findOne({ _id: `${h.channel.id}:${h.threadTs}` });
    if (prev && tsNum(prev.lastTs) >= h.ts) continue;
    const cur = isDm(kind) ? await SlackInboxCursors.findOne({ _id: h.channel.id }) : null;
    const conv: Conv = { id: h.channel.id, kind, name: cur?.name ?? `#${h.channel.name ?? h.channel.id}` };
    await refreshThread(conv, h.threadTs, prev, isDm(kind) ? 'dm' : undefined, h.reason);
  }
  return true;
}

async function searchDiscover(budgetLeft: () => number, dmDue: Map<string, number>) {
  let allBackfilled = true;
  for (const { key, q, reason } of searchQueries()) {
    const metaId = `search:${key}`;
    const saved = await SlackInboxMeta.findOne({ _id: metaId });
    const cur: SearchCursor = saved ? JSON.parse(saved.value) : { page: 1, backfilled: false, high: 0 };
    const save = () => SlackInboxMeta.updateOne({ _id: metaId }, { $set: { value: JSON.stringify(cur) } }, { upsert: true });
    if (!cur.backfilled) {
      const from = cur.after ?? windowStart();
      for (let n = 0; n < SEARCH_PAGES_PER_CYCLE && budgetLeft() > 1; n++) {
        const j = await user('search.messages', { query: `${q} after:${searchDay(from)}`, count: '100', page: String(cur.page), sort: 'timestamp', sort_dir: 'asc' });
        const hits = ((j.messages?.matches ?? []).map((m: SlackJson) => toHit(m, reason)).filter(Boolean) as Hit[])
          .filter((h) => cur.after === undefined || h.ts > cur.after);
        if (!(await handleHits(hits, budgetLeft, dmDue))) break; // page repeats next cycle; handled hits dedupe on lastTs
        for (const h of hits) cur.high = Math.max(cur.high, h.ts);
        if (cur.page >= (j.messages?.paging?.pages ?? 1)) { cur.backfilled = true; cur.page = 1; delete cur.after; break; }
        cur.page++;
        await save();
      }
    } else {
      const fresh: Hit[] = [];
      let reached = false;
      let read = 0;
      for (let page = 1; page <= SEARCH_PAGES_PER_CYCLE && budgetLeft() > 1; page++) {
        const j = await user('search.messages', { query: `${q} after:${searchDay(cur.high)}`, count: '100', page: String(page), sort: 'timestamp', sort_dir: 'desc' });
        read++;
        const hits = (j.messages?.matches ?? []).map((m: SlackJson) => toHit(m, reason)).filter(Boolean) as Hit[];
        const newer = hits.filter((h) => h.ts > cur.high);
        fresh.push(...newer);
        if (newer.length < hits.length || page >= (j.messages?.paging?.pages ?? 1)) { reached = true; break; }
      }
      if (reached) {
        fresh.sort((x, y) => x.ts - y.ts);
        for (const h of fresh) {
          if (!(await handleHits([h], budgetLeft, dmDue))) break;
          cur.high = Math.max(cur.high, h.ts);
        }
      } else if (read === SEARCH_PAGES_PER_CYCLE) {
        Object.assign(cur, { backfilled: false, page: 1, after: cur.high }); // more is new than the pages hold
      } // else the budget ran out before the watermark: the same read repeats next cycle
    }
    await save();
    if (!cur.backfilled) allBackfilled = false;
  }
  searchCursorsState.backfilled = allBackfilled;
}

// ---------- the cycle ----------
const COLD_PER_CYCLE = 4;
const REFRESH_PER_CYCLE = 5;
const NAMES_RETRY_MS = 10 * 60_000;
export async function syncOnce() {
  const budget = Math.max(5, Math.floor((config.slackInboxCallsPerMin * config.slackInboxPollMs) / 60_000));
  const startCalls = callCount;
  beginCycle(budget);
  const left = cycleLeft;
  // room kept for the reply rotation, scaled down so a low ceiling still polls
  const reserve = Math.min(REFRESH_PER_CYCLE, Math.floor(budget / 3));

  if ((!names.size || Date.now() - namesLoadedAt > 6 * 3600_000) && Date.now() - namesTriedAt > NAMES_RETRY_MS) {
    namesTriedAt = Date.now();
    try { await loadNames(); stickyWarnings.delete('names'); } catch (e) {
      stickyWarnings.set('names', `user names could not be loaded (${errMsg(e)}); ids show until the next try`);
      console.error(`slack inbox: users.list failed (${errMsg(e)})`);
    }
  }
  if (Date.now() - listedAt > LIST_TTL_MS) await refreshConversations();
  const all = await SlackInboxCursors.find({ member: true }).toArray();
  const byId = new Map(all.map((c) => [c._id, c]));
  const conv = (id: string): Conv | null => { const c = byId.get(id); return c ? { id, kind: c.kind, name: c.name } : null; };

  const dmDue = new Map<string, number>(); // DMs search saw newer messages in than their cursor
  if (status.searchEnabled) await searchDiscover(() => left() - Math.floor(budget * 0.4), dmDue); // 40% kept for DM polling

  // threads with a Feedback row are tickets whatever the channel rules say
  for (const t of await trackedThreads(new Date(windowStart() * 1000))) {
    if (left() <= 0) break;
    const cv = conv(t.channel);
    if (!cv) continue;
    const prev = await SlackThreads.findOne({ _id: `${t.channel}:${t.ts}` });
    if (!prev) await refreshThread(cv, t.ts, null, 'tracked');
  }

  const ws = windowStart();
  const polled = (c: SlackInboxCursor) => c.lastPolledAt?.getTime() ?? 0;
  // with search on, channels come from search; DMs and the PR review channel are still read directly
  const eligible = all.filter((c) => !status.searchEnabled || isDm(c.kind) || c._id === config.gabbarPRReviewChannelId);
  // search saw something newer, or a capped pass is mid-way
  const due = eligible.filter((c) => (dmDue.get(c._id) ?? 0) > tsNum(c.latestTs) || (c.scanned && c.passFloor));
  const rest = eligible.filter((c) => !due.includes(c));
  const hot = rest.filter((c) => c.scanned && tsNum(c.latestTs) >= ws).sort((a, b) => polled(a) - polled(b));
  const unscanned = rest.filter((c) => !c.scanned);
  const cold = rest.filter((c) => c.scanned && tsNum(c.latestTs) < ws).sort((a, b) => polled(a) - polled(b));
  // search flags changed DMs (to:me/from:me), so with it on the hot set only needs a slow safety rotation
  const mixed: SlackInboxCursor[] = [];
  for (let i = 0; i < Math.max(hot.length, unscanned.length); i++) {
    if (unscanned[i]) mixed.push(unscanned[i]!); // first, so the one guaranteed poll moves the backfill
    if (hot[i]) mixed.push(hot[i]!);
  }
  const queue = status.searchEnabled
    ? [...due, ...unscanned, ...hot.slice(0, 3), ...cold.slice(0, 2)]
    : [...due, ...mixed, ...cold.slice(0, COLD_PER_CYCLE)];
  let polledN = 0;
  for (const c of queue) {
    if (polledN && left() <= reserve) break; // the first always runs: a tiny ceiling still moves the backfill
    polledN++;
    try { await pollConversation(c); } catch (e) {
      const msg = errMsg(e);
      // a conversation we cannot read is marked scanned so it cannot starve the rest
      if (/not_in_channel|channel_not_found|missing_scope/.test(msg)) await SlackInboxCursors.updateOne({ _id: c._id }, { $set: { scanned: true, lastPolledAt: new Date() } });
      else throw e;
    }
  }

  // threads whose parent is older than the poll lookback only change through replies: rotate them
  const stale = await SlackThreads.find({ threadTs: { $ne: null }, lastTs: { $gte: tsStr(ws) }, gone: { $ne: true } }).sort({ checkedAt: 1 }).limit(REFRESH_PER_CYCLE).toArray();
  for (const t of stale) {
    if (left() <= 0) break;
    const cv = conv(t.channel) ?? { id: t.channel, kind: t.channelKind, name: t.channelName };
    try { await refreshThread(cv, t.threadTs!, t, t.reason === 'tracked' ? 'tracked' : undefined); } catch (e) {
      // to the back of the rotation, so one failing thread cannot hold the front
      await SlackThreads.updateOne({ _id: t._id }, { $set: { checkedAt: new Date() } });
      throw e;
    }
  }

  const counts = { im: zero(), mpim: zero(), channel: zero(), group: zero() };
  for (const c of await SlackInboxCursors.find({ member: true }).toArray()) {
    const k = counts[c.kind];
    k.total++;
    if (c.scanned) k.scanned++;
    if (c.scanned && tsNum(c.latestTs) >= ws) k.hot++;
  }
  status.counts = counts;
  try { await triagePass(ownerId, tsStr(ws)); triageWarnings.delete('pass'); } catch (e) {
    triageWarnings.set('pass', `triage pass failed (${errMsg(e)}); retrying next cycle`);
  }
  try { await forwardPass({ ownerId, botUserId, teamId: status.teamId }, tsStr(ws)); forwardWarnings.delete('pass'); } catch (e) {
    forwardWarnings.set('pass', `forwarding pass failed (${errMsg(e)}); retrying next cycle`);
  }
  status.searchBackfilled = searchCursorsState.backfilled;
  status.backfillComplete = status.searchEnabled
    ? searchCursorsState.backfilled && counts.im.scanned === counts.im.total && counts.mpim.scanned === counts.mpim.total
    : Object.values(counts).every((k) => k.scanned === k.total);
  status.callsLastCycle = callCount - startCalls;
  status.lastSyncAt = new Date().toISOString();
  status.lastError = null;
}

// ---------- API helpers (routes live in api.ts) ----------
const DONE_VISIBLE_DAYS = 7;
type Ctx = Awaited<ReturnType<typeof routeCtx>>;
type LinkedTask = Pick<Task, '_id' | 'projectId' | 'shortId' | 'status'> & { completedAt?: Date };
const present = (t: SlackThreadDoc, ctx: Ctx, task?: LinkedTask) => {
  const { doneUndo, dmHistory, dmHistoryBefore, dmPlan, dmRetry, dmRoots, dmThrough, dmCheckedAt, ...view } = t;
  const override = t.closedAtTs && tsNum(t.closedAtTs) >= tsNum(t.lastTs) ? 'done' as const
    : t.reopenedAtTs && tsNum(t.reopenedAtTs) >= tsNum(t.lastTs) ? 'reopened' as const : null;
  const lastAsk = Math.max(tsNum(t.dmAnchor), tsNum(t.lastInboundTs));
  const taskDone = !override && task?.completedAt !== undefined && task.completedAt.getTime() >= lastAsk * 1000;
  const anchorMessage = t.dmAnchor && (t.messages.find(m => m.ts === t.dmAnchor) ?? { ...t.messages[0]!, ts: t.dmAnchor, text: t.title });
  const evidence = anchorMessage ? { messages: [anchorMessage], threadTs: t.dmAnchor!, taskRef: t.taskRef } : t;
  return {
    ...view, id: t._id, state: taskDone ? 'done' as const : ticketState(t), untriaged: !taskDone && !validTriage(t),
    linkedTask: task?.shortId ?? null, taskDone,
    ...workItemEvidence(evidence, ctx.active),
    suggestedProject: pickProject(t, ctx)?.project ?? null,
    override,
  };
};
async function linkedTasks(tickets: SlackThreadDoc[]) {
  const dm = tickets.filter(t => t.dmAnchor);
  if (!dm.length) return new Map<string, LinkedTask>();
  const projects = await Projects.find({}, { projection: { prefix: 1, capId: 1 } }).toArray();
  const context = new Map(projects.map(p => [p.prefix, p]));
  const byTicket = new Map(dm.map(t => [t._id, dmTaskEvidence({ taskRef: t.taskRef, title: t.messages.find(m => m.ts === t.dmAnchor)?.text ?? t.title }, context)]));
  const refs = [...new Set([...byTicket.values()].flatMap(ref => ref ? [ref] : []))];
  const tasks: LinkedTask[] = refs.length
    ? await Tasks.find({ shortId: { $in: refs } }, { projection: { projectId: 1, shortId: 1, status: 1 } }).toArray() : [];
  const completed = new Map(tasks.filter(task => task.status === 'done' && task._id).map(task => [task._id!.toString(), task]));
  if (completed.size) {
    const events = await Events.find({
      projectId: { $in: [...completed.values()].map(task => task.projectId) },
      taskId: { $in: [...completed.values()].map(task => task._id!) },
      text: { $regex: '^[A-Z0-9]+-\\d+ (?:updated \\([^)]*\\)|auto-advanced) → ' },
    }).sort({ at: 1, _id: 1 }).toArray();
    for (const event of events) {
      const task = completed.get(event.taskId!.toString())!;
      const status = event.text.match(/ → (\w+)(?: |$)/)?.[1];
      if (status === 'done') task.completedAt ??= event.at;
      else delete task.completedAt;
    }
  }
  const byRef = new Map(tasks.map(task => [task.shortId, task]));
  const occurrences = new Map<string, number>();
  for (const t of dm) {
    const ref = byTicket.get(t._id);
    if (ref) {
      const key = `${t.channel}:${ref}`;
      occurrences.set(key, (occurrences.get(key) ?? 0) + 1);
    }
  }
  return new Map(dm.flatMap(t => {
    const ref = byTicket.get(t._id);
    const task = ref && (t.taskRef || occurrences.get(`${t.channel}:${ref}`) === 1) ? byRef.get(ref) : undefined;
    return task ? [[t._id, task] as const] : [];
  }));
}
export async function listTickets(project: string | null) {
  const ws = tsStr(windowStart());
  const docs = await SlackThreads.find({ lastTs: { $gte: ws } },
    { projection: { dmHistory: 0, dmPlan: 0, dmRetry: 0, dmRoots: 0, doneUndo: 0, dmCheckedAt: 0 } })
    .sort({ lastTs: -1 }).limit(2000).toArray();
  const published = new Map(docs.filter(t => t.dmThrough).map(t => [t.channel, t.dmThrough!]));
  const missing = [...new Set(docs.filter(t => t.dmAnchor && !published.has(t.channel)).map(t => `${t.channel}:dm`))];
  if (missing.length) {
    const parents = await SlackThreads.find({ _id: { $in: missing }, dmThrough: { $exists: true } },
      { projection: { channel: 1, dmThrough: 1 } }).toArray();
    for (const t of parents) published.set(t.channel, t.dmThrough!);
  }
  const current = docs.filter(t => !t.dmAnchor || tsNum(t.dmAnchor) <= tsNum(published.get(t.channel)));
  const folded = new Set(current.flatMap(t => (t.dmSources ?? []).map(ts => `${t.channel}:${ts}`)));
  const visible = current.flatMap(t => {
    if (folded.has(t._id) || (project && t.project !== project)) return [];
    if (!t.dmThrough) return [t];
    const pending = t.messages.filter(message => tsNum(message.ts) > tsNum(t.dmThrough));
    if (!pending.length) return [];
    return [{ ...t, messages: pending, title: clip(pending[0]!.text), messageCount: pending.length,
      lastInboundTs: pending.findLast(message => !message.via)?.ts ?? null,
      lastOutboundTs: pending.findLast(message => message.via)?.ts ?? null, triage: null }];
  });
  const doneCutoff = Date.now() - DONE_VISIBLE_DAYS * 86_400_000;
  const ctx = await routeCtx(botUserId, forwardStats.cutoff ?? '0');
  const tasks = await linkedTasks(current);
  const tickets = visible
    .map(t => present(t, ctx, tasks.get(t._id)))
    .filter(t => t.state !== 'done' || (t.override === 'done' ? (t.closedAt?.getTime() ?? tsNum(t.lastTs) * 1000) : Math.max(tsNum(t.lastTs) * 1000, t.taskDone ? tasks.get(t.id)!.completedAt!.getTime() : 0)) >= doneCutoff);
  const mentioned = new Set<string>();
  for (const t of tickets) for (const m of t.messages) for (const x of m.text.matchAll(/<@([UW][A-Z0-9]+)>/g)) mentioned.add(x[1]!);
  const nameMap: Record<string, string> = {};
  for (const id of mentioned) { const n = names.get(id); if (n) nameMap[id] = n; }
  const projects = await Projects.find({ archivedAt: null }, { projection: { prefix: 1, name: 1, capId: 1 } }).sort({ rank: 1, createdAt: -1 }).toArray();
  return { tickets, names: nameMap, projects: projects.map((p) => ({ prefix: p.prefix, name: p.name, capId: p.capId })) };
}

export const TICKET_ID = /^[CDG][A-Z0-9]{6,20}:(?:\d{6,12}\.\d{1,8}|dm(?::\d{6,12}\.\d{1,8})?)$/;
export async function patchTicket(id: string, b: { done?: string; project?: string | null; taskRef?: string | null; expectedLastTs?: string; undoToken?: string }) {
  const t = await SlackThreads.findOne({ _id: id });
  if (!t) return { status: 404 as const, error: 'ticket not found' };
  const now = new Date();
  const set: Partial<SlackThreadDoc> = { updatedAt: now };
  const unset: { doneUndo?: ''; reopenedAtTs?: '' } = {};
  const stale = { status: 409 as const, error: 'This item changed. Refresh and try again.' };
  if (t.dmThrough || t.dmPlan) return stale;
  let undoToken: string | undefined;
  if (b.undoToken !== undefined) {
    if (b.done !== undefined || b.project !== undefined || b.taskRef !== undefined) return { status: 400 as const, error: 'Undo must be requested on its own' };
    const undo = t.doneUndo;
    if (!undo || undo.token !== b.undoToken || undo.expiresAt <= now || undo.lastTs !== t.lastTs) return stale;
    set.closedAtTs = undo.closedAtTs;
    set.closedAt = undo.closedAt;
    if (undo.reopenedAtTs === undefined) unset.reopenedAtTs = '';
    else set.reopenedAtTs = undo.reopenedAtTs;
    unset.doneUndo = '';
  }
  if (b.done !== undefined) {
    if (b.expectedLastTs !== undefined && b.expectedLastTs !== t.lastTs) return stale;
    if (b.done !== 'true' && b.done !== 'false') return { status: 400 as const, error: 'done must be "true" or "false"' };
    if (b.done === 'true' && b.expectedLastTs && tsNum(t.closedAtTs) >= tsNum(t.lastTs)) return stale;
    set.closedAtTs = b.done === 'true' ? t.lastTs : null;
    set.closedAt = b.done === 'true' ? now : null;
    if (b.done === 'true') {
      undoToken = randomUUID();
      set.doneUndo = {
        token: undoToken, expiresAt: new Date(now.getTime() + 12_000), lastTs: t.lastTs,
        closedAt: t.closedAt, closedAtTs: t.closedAtTs,
        ...(t.reopenedAtTs === undefined ? {} : { reopenedAtTs: t.reopenedAtTs }),
      };
    } else unset.doneUndo = '';
    set.reopenedAtTs = b.done === 'true' ? null : t.lastTs; // reopen beats triage until a newer message
  }
  if (b.taskRef !== undefined) {
    if (b.taskRef === null || !b.taskRef.trim()) set.taskRef = null;
    else {
      const task = await Tasks.findOne({ shortId: b.taskRef.trim().toUpperCase() }, { projection: { shortId: 1, projectId: 1 } });
      if (!task) return { status: 404 as const, error: `task ${b.taskRef} not found` };
      set.taskRef = task.shortId;
      if (b.project === undefined && !t.project) {
        const p = await Projects.findOne({ _id: task.projectId }, { projection: { prefix: 1 } });
        if (p) { set.project = p.prefix; set.projectSource = 'manual'; }
      }
    }
  }
  if (b.project !== undefined) {
    // cleared: back to automatic attribution, so feedback can set it again
    if (b.project === null || !b.project.trim()) { set.project = null; set.projectSource = null; }
    else {
      const p = await Projects.findOne({ prefix: b.project.trim().toUpperCase() }, { projection: { prefix: 1 } });
      if (!p) return { status: 404 as const, error: `project ${b.project} not found` };
      set.project = p.prefix;
      set.projectSource = 'manual';
    }
  }
  const checked = b.done !== undefined || b.undoToken !== undefined;
  const doc = await SlackThreads.findOneAndUpdate({
    _id: id, dmThrough: { $exists: false }, dmPlan: { $exists: false },
    ...(checked ? {
      lastTs: t.lastTs, closedAt: t.closedAt, closedAtTs: t.closedAtTs, reopenedAtTs: t.reopenedAtTs ?? null,
      'doneUndo.token': t.doneUndo?.token ?? null,
      ...(b.undoToken !== undefined ? { 'doneUndo.expiresAt': { $gt: new Date() } } : {}),
    } : {}),
  }, { $set: set, ...(Object.keys(unset).length ? { $unset: unset } : {}) }, { returnDocument: 'after' });
  if (!doc) return stale;
  return { status: 200 as const, ticket: { ...await presentUpdated(doc), ...(undoToken ? { undoToken } : {}) } };
}

async function presentUpdated(doc: SlackThreadDoc) {
  const peers = doc.dmAnchor
    ? await SlackThreads.find({ channel: doc.channel, dmAnchor: { $exists: true }, lastTs: { $gte: tsStr(windowStart()) } }).toArray()
    : [];
  const task = (await linkedTasks(peers)).get(doc._id);
  return present(doc, await routeCtx(botUserId, forwardStats.cutoff ?? '0'), task);
}

async function forwardSplitDm(t: SlackThreadDoc, project: string) {
  if (!fileInboxFeedback) return { ok: false as const, error: 'forwarding is not wired to the feedback path' };
  const inbound = t.messages.findLast(message => !message.via);
  const trigger = inbound ?? t.messages.at(-1);
  const sourceId = `${t.channel}:${trigger?.sourceThreadTs ?? 'dm'}`;
  const ts = trigger?.ts ?? t.lastTs;
  const source = await SlackThreads.findOne({ _id: sourceId, 'forwarded.project': project });
  const previous = source?.forwarded;
  // The original may have appended this exact inbound message to an earlier feedback row.
  const sourceMessages = previous ? source!.messages.filter(message => tsNum(message.ts) <= tsNum(previous.forTs)) : [];
  const sourceTrigger = sourceMessages.findLast(message => !message.via) ?? sourceMessages.at(-1);
  const result = previous && sourceTrigger?.ts === ts
    ? { status: 200, body: { shortId: previous.feedbackRef, idempotent: true } }
    : await fileInboxFeedback({
      project, author: trigger?.userName.trim() || 'Slack', body: feedbackBody(t, status.teamId),
      idempotencyKey: `slack-inbox:${sourceId}:${ts}`,
    }, { source: 'slack-inbox', slackInboxTicket: t._id });
  if (result.status !== 200) return { ok: false as const, error: String(result.body.error ?? `filing failed (${result.status})`) };
  await SlackThreads.updateOne({ _id: t._id, lastTs: t.lastTs }, { $set: { forwarded: {
    project, feedbackRef: String(result.body.shortId), at: new Date(), by: 'manual', rule: 'manual', forTs: t.lastTs,
  } } });
  return { ok: true as const, idempotent: result.body.idempotent === true };
}

// manual "Send to project": any ticket, old ones included, whatever the skip rules say
export async function forwardManually(id: string, project: string) {
  const t = await SlackThreads.findOne({ _id: id });
  if (!t) return { status: 404 as const, error: 'ticket not found' };
  const p = await Projects.findOne({ prefix: project.trim().toUpperCase(), archivedAt: null }, { projection: { prefix: 1 } });
  if (!p) return { status: 404 as const, error: `no active project ${project}` };
  const r = t.dmAnchor ? await forwardSplitDm(t, p.prefix) : await forwardTicket(t, p.prefix, 'manual', 'manual', status.teamId);
  if (!r.ok) return { status: 400 as const, error: r.error };
  const doc = (await SlackThreads.findOne({ _id: id }))!;
  return { status: 200 as const, ticket: await presentUpdated(doc), idempotent: r.idempotent };
}

// ---------- start ----------
export function startSlackInbox(log: (s: string) => void = console.log): () => void {
  if (!config.slackUserToken) {
    log('slack inbox off: SLACK_USER_TOKEN is not set');
    return () => {};
  }
  let stopped = false;
  void (async () => {
    try {
      const { j, headers } = await slack(config.slackUserToken, 'auth.test', {});
      ownerId = j.user_id;
      ownerHandle = j.user ?? '';
      status.teamId = j.team_id ?? null;
      const scopes = (headers.get('x-oauth-scopes') ?? '').split(',').map((s) => s.trim());
      status.searchEnabled = scopes.includes('search:read');
      if (config.gabbarOwnerId && ownerId !== config.gabbarOwnerId) log('slack inbox: SLACK_USER_TOKEN belongs to a different user than GABBAR_OWNER_ID');
      if (config.slackBotToken) botUserId = (await bot('auth.test')).user_id ?? '';
    } catch (e) {
      status.lastError = `auth.test failed: ${errMsg(e)}`;
      log(`slack inbox: ${status.lastError}`);
      return;
    }
    log(`slack inbox on: ${status.searchEnabled ? 'workspace search' : 'conversation rotation (no search:read)'}, ${config.slackInboxCallsPerMin} calls/min ceiling`);
    if (config.slackInboxForward) log(`slack inbox forwarding on: new actionable tickets after ${new Date(Number(await ensureCutoff()) * 1000).toISOString()} become pending feedback (catch-all ${config.slackInboxDefaultProject})`);
    while (!stopped) {
      try { await syncOnce(); } catch (e) {
        status.lastError = errMsg(e);
        console.error(`slack inbox sync failed: ${status.lastError}`);
      }
      await sleep(config.slackInboxPollMs);
    }
  })();
  return () => { stopped = true; };
}

// test seams: the sync internals, driven against a fake Slack and a scratch database
export const __test = {
  pollConversation, refreshThread, searchDiscover, writeTicket, beginCycle,
  setIdentity(owner: string, botUser = '', team: string | null = null) { ownerId = owner; botUserId = botUser; status.teamId = team; },
  reset() { callLog.length = 0; names.clear(); goneIds.clear(); refreshedThisCycle.clear(); listedAt = 0; namesLoadedAt = 0; namesTriedAt = 0; stickyWarnings.clear(); cycleWarnings.clear(); cycleBudget = Infinity; },
};
