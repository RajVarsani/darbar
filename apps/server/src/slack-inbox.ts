// DAR-436: private Slack inbox. Read-only against Slack: history/replies/list/info only, never a
// post, a mark or a reaction. One sequential sync loop under a sliding-window call ceiling.
import { config, SlackThreads, SlackInboxCursors, SlackInboxMeta, Projects, Tasks } from '@darbar/core';
import type { SlackChannelKind, SlackInboxCursor, SlackInboxMessage, SlackInboxReason, SlackInboxState, SlackInboxVia, SlackThreadDoc } from '@darbar/core';

// ---------- pure derived state (unit-tested) ----------
const tsNum = (ts: string | null | undefined) => (ts ? Number(ts) : 0);

export function ticketState(t: Pick<SlackThreadDoc, 'messages' | 'lastTs' | 'closedAtTs'>): SlackInboxState {
  if (t.closedAtTs && tsNum(t.closedAtTs) >= tsNum(t.lastTs)) return 'done';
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
};
const zero = (): KindCount => ({ total: 0, scanned: 0, hot: 0 });
const status: SlackInboxStatus = {
  enabled: false, lastSyncAt: null, lastError: null, searchEnabled: false, teamId: null,
  windowDays: config.slackInboxBackfillDays,
  counts: { im: zero(), mpim: zero(), channel: zero(), group: zero() },
  backfillComplete: false, searchBackfilled: false, callsLastCycle: 0, callsPerMin: config.slackInboxCallsPerMin,
};
export const slackInboxStatus = (): SlackInboxStatus => ({ ...status, enabled: !!config.slackUserToken });

// api.ts owns the by-slack feedback query; handed in so it is not duplicated here
type FeedbackHit = { shortId: string; projectPrefix: string | null } | null;
let feedbackBySlack: (channel: string, ts: string) => Promise<FeedbackHit> = async () => null;
let trackedThreads: (since: Date) => Promise<{ channel: string; ts: string }[]> = async () => [];
export function configureSlackInbox(hooks: { feedbackBySlack: typeof feedbackBySlack; trackedThreads: typeof trackedThreads }) {
  feedbackBySlack = hooks.feedbackBySlack;
  trackedThreads = hooks.trackedThreads;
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

// ---------- identity + names ----------
let ownerId = '';
let ownerHandle = '';
let botUserId = '';
const names = new Map<string, string>();
let namesLoadedAt = 0;
export const nameOf = (id: string) => names.get(id) ?? null;

async function loadNames() {
  if (!config.slackBotToken) return;
  let cursor = '';
  do {
    const j = await bot('users.list', { limit: '200', ...(cursor ? { cursor } : {}) });
    for (const m of j.members ?? []) names.set(m.id, m.profile?.display_name || m.real_name || m.name || m.id);
    cursor = j.response_metadata?.next_cursor ?? '';
  } while (cursor);
  namesLoadedAt = Date.now();
}
async function resolveName(id: string): Promise<string> {
  const hit = names.get(id);
  if (hit) return hit;
  if (!config.slackBotToken) return id;
  try {
    const j = await bot('users.info', { user: id });
    const n = j.user?.profile?.display_name || j.user?.real_name || j.user?.name || id;
    names.set(id, n);
    return n;
  } catch {
    names.set(id, id); // do not retry an unresolvable id every cycle
    return id;
  }
}

// ---------- message shaping ----------
const KEEP_SUBTYPES = new Set([undefined, 'bot_message', 'thread_broadcast', 'file_share', 'me_message']);
const KEEP = 30;
const owned = (u: string | null): SlackInboxVia => (u && u === ownerId ? 'raj' : u && botUserId && u === botUserId ? 'gabbar' : null);
const mentionsOwner = (text: string) => !!ownerId && text.includes(`<@${ownerId}>`);

async function shape(m: SlackJson): Promise<SlackInboxMessage> {
  const u: string | null = m.user ?? null;
  const userName = u ? await resolveName(u) : m.bot_profile?.name || m.username || 'bot';
  const files = (m.files ?? []).map((f: SlackJson) => `[file: ${f.name ?? f.title ?? 'attachment'}]`).join(' ');
  const text = String(m.text ?? '').trim() || files || (m.attachments?.[0]?.fallback ?? '');
  return { ts: String(m.ts), user: u, userName, text, via: owned(u) };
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

async function writeTicket(
  conv: Conv, threadTs: string | null, all: SlackInboxMessage[], baseReason: SlackInboxReason,
  existing: SlackThreadDoc | null, extraCount = 0,
) {
  if (!all.length) return;
  all.sort((a, b) => tsNum(a.ts) - tsNum(b.ts));
  const last = all[all.length - 1]!;
  if (tsNum(last.ts) < windowStart() && !existing) return;
  const messages = all.slice(-KEEP);
  const fb = threadTs ? await feedbackBySlack(conv.id, threadTs) : null;
  const reason: SlackInboxReason = fb ? 'tracked' : baseReason;
  const now = new Date();
  const set: Partial<SlackThreadDoc> = {
    channel: conv.id, channelKind: conv.kind, channelName: conv.name, threadTs,
    title: (threadTs ? all[0]! : messages[0]!).text.slice(0, 300),
    messages, messageCount: Math.max(all.length + extraCount, messages.length),
    lastTs: last.ts, reason, feedbackRef: fb?.shortId ?? existing?.feedbackRef ?? null,
    checkedAt: now, updatedAt: now, ...summarise(messages),
  };
  if (fb?.projectPrefix && existing?.projectSource !== 'manual') { set.project = fb.projectPrefix; set.projectSource = 'feedback'; }
  const id = `${conv.id}:${threadTs ?? 'dm'}`;
  if (existing) await SlackThreads.updateOne({ _id: id }, { $set: set });
  else await SlackThreads.insertOne({
    ...(set as Omit<SlackThreadDoc, '_id'>),
    _id: id, closedAtTs: null, closedAt: null, taskRef: null, createdAt: now,
    project: set.project ?? null, projectSource: set.projectSource ?? null,
  });
}

async function fetchReplies(channel: string, ts: string): Promise<SlackJson[]> {
  const out: SlackJson[] = [];
  let cursor = '';
  for (let page = 0; page < 3; page++) {
    const j = await user('conversations.replies', { channel, ts, limit: '200', ...(cursor ? { cursor } : {}) });
    out.push(...(j.messages ?? []));
    cursor = j.response_metadata?.next_cursor ?? '';
    if (!cursor || !j.has_more) break;
  }
  return out;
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

const refreshedThisCycle = new Set<string>();
async function refreshThread(conv: Conv, threadTs: string, existing: SlackThreadDoc | null, forced?: SlackInboxReason, fallback?: SlackInboxReason) {
  const id = `${conv.id}:${threadTs}`;
  if (refreshedThisCycle.has(id)) return;
  refreshedThisCycle.add(id);
  const raw = (await fetchReplies(conv.id, threadTs)).filter(keep);
  if (!raw.length) { if (existing) await SlackThreads.updateOne({ _id: id }, { $set: { checkedAt: new Date() } }); return; }
  const reason = forced ?? (isDm(conv.kind) ? 'dm' : channelReason(conv, raw)) ?? existing?.reason ?? fallback ?? null;
  if (!reason) return;
  const parentCount = Number(raw[0]?.reply_count ?? 0) + 1;
  const msgs = await Promise.all(raw.map(shape));
  await writeTicket(conv, threadTs, msgs, reason, existing, Math.max(0, parentCount - msgs.length));
}

// ---------- conversation polling ----------
const CHANNEL_LOOKBACK_DAYS = 3; // re-read recent parents so a later reply by the owner is noticed
async function pollConversation(c: SlackInboxCursor) {
  const conv: Conv = { id: c._id, kind: c.kind, name: c.name };
  const ws = windowStart();
  const oldest = isDm(c.kind)
    ? Math.max(ws, tsNum(c.latestTs))
    : c.scanned ? Math.max(ws, Date.now() / 1000 - CHANNEL_LOOKBACK_DAYS * 86_400) : ws;
  const raw: SlackJson[] = [];
  let cursor = '';
  for (let page = 0; page < (c.scanned ? 2 : 3); page++) {
    const j = await user('conversations.history', { channel: c._id, oldest: tsStr(oldest), limit: '200', ...(cursor ? { cursor } : {}) });
    raw.push(...(j.messages ?? []));
    cursor = j.response_metadata?.next_cursor ?? '';
    if (!cursor || !j.has_more) break;
  }
  const kept = raw.filter((m) => keep(m) && tsNum(m.ts) > (isDm(c.kind) ? tsNum(c.latestTs) : 0));
  const newest = kept.reduce((mx, m) => Math.max(mx, tsNum(m.ts), tsNum(m.latest_reply)), tsNum(c.latestTs));
  const existing = new Map((await SlackThreads.find({ channel: c._id }).toArray()).map((t) => [t._id, t]));

  if (isDm(c.kind)) {
    const stream = kept.filter((m) => !m.thread_ts || m.thread_ts === m.ts);
    if (stream.length) {
      const prev = existing.get(`${c._id}:dm`) ?? null;
      const fresh = await Promise.all(stream.map(shape));
      const known = new Set((prev?.messages ?? []).map((m) => m.ts));
      const added = fresh.filter((m) => !known.has(m.ts));
      if (added.length) await writeTicket(conv, null, [...(prev?.messages ?? []), ...added], 'dm', prev, (prev?.messageCount ?? 0) - (prev?.messages.length ?? 0));
    }
  }
  for (const m of kept) {
    if (m.thread_ts && m.thread_ts !== m.ts) continue; // only parents; replies come from conversations.replies
    const id = `${c._id}:${m.ts}`;
    const prev = existing.get(id) ?? null;
    const replies = Number(m.reply_count ?? 0);
    if (isDm(c.kind)) {
      if (replies && (!prev || tsNum(m.latest_reply) > tsNum(prev.lastTs))) await refreshThread(conv, m.ts, prev, 'dm');
      continue;
    }
    if (!channelReason(conv, [m]) && !prev) continue;
    if (replies && (!prev || tsNum(m.latest_reply) > tsNum(prev.lastTs))) await refreshThread(conv, m.ts, prev);
    else if (!replies && !prev) await writeTicket(conv, m.ts, [await shape(m)], channelReason(conv, [m])!, null);
  }
  await SlackInboxCursors.updateOne({ _id: c._id }, {
    $set: { latestTs: newest ? tsStr(newest) : c.latestTs, lastPolledAt: new Date(), scanned: true },
  });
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
      cursor = j.response_metadata?.next_cursor ?? '';
    } while (cursor);
  }
  await SlackInboxCursors.updateMany({ _id: { $nin: [...seen] } }, { $set: { member: false } });
  listedAt = Date.now();
}

// ---------- search discovery (only when the token carries search:read) ----------
// Per query: an ascending paged backfill over the window (page numbers stay stable as new messages
// land at the end), then descending incremental passes that stop at the high-water ts.
type SearchCursor = { page: number; backfilled: boolean; high: number };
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
      for (let n = 0; n < SEARCH_PAGES_PER_CYCLE && budgetLeft() > 1; n++) {
        const j = await user('search.messages', { query: `${q} after:${searchDay(windowStart())}`, count: '100', page: String(cur.page), sort: 'timestamp', sort_dir: 'asc' });
        const hits = (j.messages?.matches ?? []).map((m: SlackJson) => toHit(m, reason)).filter(Boolean) as Hit[];
        if (!(await handleHits(hits, budgetLeft, dmDue))) break; // page repeats next cycle; handled hits dedupe on lastTs
        for (const h of hits) cur.high = Math.max(cur.high, h.ts);
        if (cur.page >= (j.messages?.paging?.pages ?? 1)) { cur.backfilled = true; break; }
        cur.page++;
        await save();
      }
    } else {
      const fresh: Hit[] = [];
      for (let page = 1; page <= SEARCH_PAGES_PER_CYCLE && budgetLeft() > 1; page++) {
        const j = await user('search.messages', { query: `${q} after:${searchDay(cur.high)}`, count: '100', page: String(page), sort: 'timestamp', sort_dir: 'desc' });
        const hits = (j.messages?.matches ?? []).map((m: SlackJson) => toHit(m, reason)).filter(Boolean) as Hit[];
        const newer = hits.filter((h) => h.ts > cur.high);
        fresh.push(...newer);
        if (newer.length < hits.length || page >= (j.messages?.paging?.pages ?? 1)) break;
      }
      fresh.sort((x, y) => x.ts - y.ts);
      for (const h of fresh) {
        if (!(await handleHits([h], budgetLeft, dmDue))) break;
        cur.high = Math.max(cur.high, h.ts);
      }
    }
    await save();
    if (!cur.backfilled) allBackfilled = false;
  }
  searchCursorsState.backfilled = allBackfilled;
}

// ---------- the cycle ----------
const COLD_PER_CYCLE = 4;
const REFRESH_PER_CYCLE = 5;
export async function syncOnce() {
  const budget = Math.max(5, Math.floor((config.slackInboxCallsPerMin * config.slackInboxPollMs) / 60_000));
  const startCalls = callCount;
  const left = () => budget - (callCount - startCalls);
  refreshedThisCycle.clear();

  if (!names.size || Date.now() - namesLoadedAt > 6 * 3600_000) await loadNames().catch((e) => console.error(`slack inbox: users.list failed (${String(e)})`));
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
  const due = eligible.filter((c) => (dmDue.get(c._id) ?? 0) > tsNum(c.latestTs));
  const rest = eligible.filter((c) => !due.includes(c));
  const hot = rest.filter((c) => c.scanned && tsNum(c.latestTs) >= ws).sort((a, b) => polled(a) - polled(b));
  const unscanned = rest.filter((c) => !c.scanned);
  const cold = rest.filter((c) => c.scanned && tsNum(c.latestTs) < ws).sort((a, b) => polled(a) - polled(b));
  // search flags changed DMs (to:me/from:me), so with it on the hot set only needs a slow safety rotation
  const mixed: SlackInboxCursor[] = [];
  for (let i = 0; i < Math.max(hot.length, unscanned.length); i++) {
    if (hot[i]) mixed.push(hot[i]!);
    if (unscanned[i]) mixed.push(unscanned[i]!);
  }
  const queue = status.searchEnabled
    ? [...due, ...unscanned, ...hot.slice(0, 3), ...cold.slice(0, 2)]
    : [...due, ...mixed, ...cold.slice(0, COLD_PER_CYCLE)];
  for (const c of queue) {
    if (left() <= REFRESH_PER_CYCLE) break; // keep room for the reply rotation below
    try { await pollConversation(c); } catch (e) {
      const msg = String(e instanceof Error ? e.message : e);
      // a conversation we cannot read is marked scanned so it cannot starve the rest
      if (/not_in_channel|channel_not_found|missing_scope/.test(msg)) await SlackInboxCursors.updateOne({ _id: c._id }, { $set: { scanned: true, lastPolledAt: new Date() } });
      else throw e;
    }
  }

  // threads whose parent is older than the poll lookback only change through replies: rotate them
  const stale = await SlackThreads.find({ threadTs: { $ne: null }, lastTs: { $gte: tsStr(ws) } }).sort({ checkedAt: 1 }).limit(REFRESH_PER_CYCLE).toArray();
  for (const t of stale) {
    if (left() <= 0) break;
    const cv = conv(t.channel) ?? { id: t.channel, kind: t.channelKind, name: t.channelName };
    await refreshThread(cv, t.threadTs!, t, t.reason === 'tracked' ? 'tracked' : undefined);
  }

  const counts = { im: zero(), mpim: zero(), channel: zero(), group: zero() };
  for (const c of await SlackInboxCursors.find({ member: true }).toArray()) {
    const k = counts[c.kind];
    k.total++;
    if (c.scanned) k.scanned++;
    if (c.scanned && tsNum(c.latestTs) >= ws) k.hot++;
  }
  status.counts = counts;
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
export async function listTickets(project: string | null) {
  const ws = tsStr(windowStart());
  const q: Record<string, unknown> = { lastTs: { $gte: ws } };
  if (project) q.project = project;
  const docs = await SlackThreads.find(q).sort({ lastTs: -1 }).limit(1000).toArray();
  const doneCutoff = Date.now() - DONE_VISIBLE_DAYS * 86_400_000;
  const tickets = docs
    .map((t) => ({ ...t, id: t._id, state: ticketState(t) }))
    .filter((t) => t.state !== 'done' || (t.closedAt ? t.closedAt.getTime() >= doneCutoff : tsNum(t.lastTs) * 1000 >= doneCutoff));
  const mentioned = new Set<string>();
  for (const t of tickets) for (const m of t.messages) for (const x of m.text.matchAll(/<@([UW][A-Z0-9]+)>/g)) mentioned.add(x[1]!);
  const nameMap: Record<string, string> = {};
  for (const id of mentioned) { const n = names.get(id); if (n) nameMap[id] = n; }
  const projects = await Projects.find({ archivedAt: null }, { projection: { prefix: 1, name: 1, capId: 1 } }).sort({ rank: 1, createdAt: -1 }).toArray();
  return { tickets, names: nameMap, projects: projects.map((p) => ({ prefix: p.prefix, name: p.name, capId: p.capId })) };
}

export const TICKET_ID = /^[CDG][A-Z0-9]{6,20}:(\d{6,12}\.\d{1,8}|dm)$/;
export async function patchTicket(id: string, b: { done?: string; project?: string | null; taskRef?: string | null }) {
  const t = await SlackThreads.findOne({ _id: id });
  if (!t) return { status: 404 as const, error: 'ticket not found' };
  const set: Partial<SlackThreadDoc> = { updatedAt: new Date() };
  if (b.done !== undefined) {
    if (b.done !== 'true' && b.done !== 'false') return { status: 400 as const, error: 'done must be "true" or "false"' };
    set.closedAtTs = b.done === 'true' ? t.lastTs : null;
    set.closedAt = b.done === 'true' ? new Date() : null;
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
    if (b.project === null || !b.project.trim()) { set.project = null; set.projectSource = 'manual'; }
    else {
      const p = await Projects.findOne({ prefix: b.project.trim().toUpperCase() }, { projection: { prefix: 1 } });
      if (!p) return { status: 404 as const, error: `project ${b.project} not found` };
      set.project = p.prefix;
      set.projectSource = 'manual';
    }
  }
  await SlackThreads.updateOne({ _id: id }, { $set: set });
  const doc = (await SlackThreads.findOne({ _id: id }))!;
  return { status: 200 as const, ticket: { ...doc, id: doc._id, state: ticketState(doc) } };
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
      status.lastError = `auth.test failed: ${String(e instanceof Error ? e.message : e)}`;
      log(`slack inbox: ${status.lastError}`);
      return;
    }
    log(`slack inbox on: ${status.searchEnabled ? 'workspace search' : 'conversation rotation (no search:read)'}, ${config.slackInboxCallsPerMin} calls/min ceiling`);
    while (!stopped) {
      try { await syncOnce(); } catch (e) {
        status.lastError = String(e instanceof Error ? e.message : e);
        console.error(`slack inbox sync failed: ${status.lastError}`);
      }
      await sleep(config.slackInboxPollMs);
    }
  })();
  return () => { stopped = true; };
}
