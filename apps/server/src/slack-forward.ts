// DAR-440: files new actionable inbox tickets as PENDING feedback on the project they belong to, so
// the T3 outbox hands them to that project's orchestrator. Never a task, never a status change, and
// never a Slack post: rows are filed through fileFeedback's internal path, which stores slack: null.
import { config, Feedback, InboxItems, Projects, SlackInboxCursors, SlackInboxMeta, SlackThreads } from '@darbar/core';
import type { SlackInboxForward, SlackInboxMessage, SlackThreadDoc } from '@darbar/core';
import { validTriage } from './slack-triage';
import { finishInboxMoves, inboxItemFeedback, itemKey, writeInbox } from './inbox-items';

const tsNum = (ts: string | null | undefined) => (ts ? Number(ts) : 0);

type Out = { status: number; body: Record<string, unknown> };
type Internal = { source: 'slack-inbox'; slackInboxTicket: string };
let fileFn: ((b: Record<string, unknown>, internal: Internal) => Promise<Out>) | null = null;
let appendFn: ((shortId: string, b: Record<string, unknown>) => Promise<Out>) | null = null;
export function configureForward(h: { fileFeedback?: typeof fileFn; appendFeedback?: typeof appendFn }) {
  if (h.fileFeedback) fileFn = h.fileFeedback;
  if (h.appendFeedback) appendFn = h.appendFeedback;
}

export const forwardWarnings = new Map<string, string>();
export type SkipRule = 'tracked' | 'to_gabbar' | 'before_cutoff' | 'untriaged' | 'not_actionable' | 'already_forwarded' | 'no_catch_all';
type PickRule = 'manual_link' | 'channel' | 'model' | 'catch_all';
export const forwardStats = {
  cutoff: null as string | null,
  lastCycle: {} as Record<string, number>, // skip rules, pick rules and 'appended'
  filedTotal: 0,
  appendedTotal: 0,
};

export type Ident = { ownerId: string; botUserId: string; teamId: string | null };
export type RouteCtx = {
  botUserId: string;
  cutoff: string;
  active: Map<string, { prefix: string; capId: string }>;
  channelProject: Map<string, string>;
  dmUser: Map<string, string | null>;
};

const CUTOFF_ID = 'forward:cutoff';
/** set once, the first time forwarding runs: nothing older is ever auto-forwarded */
export async function ensureCutoff(): Promise<string> {
  await SlackInboxMeta.updateOne({ _id: CUTOFF_ID }, { $setOnInsert: { value: (Date.now() / 1000).toFixed(6) } }, { upsert: true });
  const v = (await SlackInboxMeta.findOne({ _id: CUTOFF_ID }))!.value;
  forwardStats.cutoff = v;
  return v;
}

export async function routeCtx(botUserId: string, cutoff: string, channels: string[] = []): Promise<RouteCtx> {
  const ps = await Projects.find({ archivedAt: null }, { projection: { prefix: 1, capId: 1, slackChannel: 1 } }).toArray();
  const active = new Map(ps.map((p) => [p.prefix, { prefix: p.prefix, capId: p.capId }]));
  const channelProject = new Map(ps.filter((p) => p.slackChannel).map((p) => [p.slackChannel!, p.prefix]));
  const cursors = channels.length ? await SlackInboxCursors.find({ _id: { $in: channels } }, { projection: { dmUser: 1 } }).toArray() : [];
  if (active.has(config.slackInboxDefaultProject)) forwardWarnings.delete('catchall');
  else forwardWarnings.set('catchall', `catch-all project ${config.slackInboxDefaultProject} does not exist: tickets that fit no project are not forwarded`);
  return { botUserId, cutoff, active, channelProject, dmUser: new Map(cursors.map((c) => [c._id, c.dmUser])) };
}

const lastInbound = (t: Pick<SlackThreadDoc, 'messages'>) => [...t.messages].reverse().find((m) => !m.via) ?? null;

// Gabbar owns anything addressed to it: it files and replies there itself
function toGabbar(t: SlackThreadDoc, ctx: RouteCtx): boolean {
  const bot = ctx.botUserId;
  if (!bot) return false;
  if (t.channelKind === 'im' && ctx.dmUser.get(t.channel) === bot) return true;
  if (t.participants.length && t.participants.every((p) => p.id === bot)) return true;
  return t.messages.some((m) => m.text.includes(`<@${bot}>`));
}

/** suggestion for any ticket, manual sends included: manual link, bound channel, model, catch-all */
export function pickProject(t: SlackThreadDoc, ctx: RouteCtx): { project: string; rule: PickRule } | null {
  if (t.project && t.projectSource === 'manual' && ctx.active.has(t.project)) return { project: t.project, rule: 'manual_link' };
  const bound = ctx.channelProject.get(t.channel);
  if (bound) return { project: bound, rule: 'channel' };
  const m = validTriage(t)?.project;
  if (m && ctx.active.has(m)) return { project: m, rule: 'model' };
  if (ctx.active.has(config.slackInboxDefaultProject)) return { project: config.slackInboxDefaultProject, rule: 'catch_all' };
  return null;
}

export type Route = { skip: SkipRule } | { append: true } | { project: string; rule: PickRule };
export function routeTicket(t: SlackThreadDoc, ctx: RouteCtx, openForward: boolean): Route {
  if (t.feedbackRef || t.reason === 'tracked') return { skip: 'tracked' };
  if (toGabbar(t, ctx)) return { skip: 'to_gabbar' };
  if (t.forwarded && tsNum(t.forwarded.forTs) >= tsNum(t.lastTs)) return { skip: 'already_forwarded' };
  // a later message on a row still open goes onto that row; a closed one starts over below
  if (t.forwarded && openForward) return { append: true };
  const lastIn = lastInbound(t);
  if (!lastIn || tsNum(lastIn.ts) <= tsNum(ctx.cutoff)) return { skip: 'before_cutoff' };
  const tr = validTriage(t);
  if (!tr) return { skip: 'untriaged' };
  if (tr.verdict !== 'needs_reply' || tr.work !== true) return { skip: 'not_actionable' };
  return pickProject(t, ctx) ?? { skip: 'no_catch_all' };
}

// ---------- the row's text: model-free header, verbatim messages, deep link ----------
const iso = (ts: string) => new Date(tsNum(ts) * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z');
const where = (t: SlackThreadDoc) => t.channelKind === 'im' ? 'a DM' : t.channelKind === 'mpim' ? `a group DM (${t.channelName})` : `a ${t.channelName} thread`;
const lines = (msgs: SlackInboxMessage[]) => msgs.map((m) => `${m.userName} (${iso(m.ts)}): ${m.text}`).join('\n');
function deepLink(t: SlackThreadDoc, teamId: string | null): string | null {
  const msg = t.threadTs || t.lastTs;
  if (!teamId || !/^T[A-Z0-9]+$/.test(teamId) || !/^[CDG][A-Z0-9]+$/.test(t.channel) || !/^\d+\.\d+$/.test(msg)) return null;
  return `slack://channel?team=${teamId}&id=${t.channel}&message=${msg}`;
}
export function feedbackBody(t: SlackThreadDoc, teamId: string | null): string {
  const lastIn = lastInbound(t);
  const sender = lastIn?.userName ?? t.messages.at(-1)?.userName ?? 'someone';
  const link = deepLink(t, teamId);
  return [
    `From the Slack inbox: ${sender} in ${where(t)}, ${iso(lastIn?.ts ?? t.lastTs)}.`,
    '',
    'Recent messages, verbatim:',
    lines(t.messages.slice(-10)),
    ...(link ? ['', `Open in Slack: ${link}`] : []),
  ].join('\n');
}

// ---------- writes ----------
async function fileSlackFeedback(id: string, key: string, project: string, author: string, body: string, note: string) {
  if (!fileFn) return { ok: false as const, error: 'forwarding is not wired to the feedback path' };
  const r = await fileFn(
    { project, author, body: (note ? `Note: ${note}\n\n` : '') + body, idempotencyKey: key },
    { source: 'slack-inbox', slackInboxTicket: id },
  );
  if (r.status !== 200) return { ok: false as const, error: String(r.body.error ?? `filing failed (${r.status})`) };
  const feedbackRef = String(r.body.shortId);
  if (note && r.body.idempotent === true && appendFn && !String(r.body.body ?? '').startsWith(`Note: ${note}\n\n`)) {
    const addition = await appendFn(feedbackRef, { author: 'Slack inbox', note: `Note: ${note}`, idempotencyKey: `${key}:note:${itemKey(note)}` });
    if (addition.status !== 200) return { ok: false as const, error: String(addition.body.error ?? `could not add note (${addition.status})`) };
  }
  return { ok: true as const, feedbackRef, idempotent: r.body.idempotent === true };
}

export async function forwardTicket(t: SlackThreadDoc, project: string, by: 'auto' | 'manual', rule: SlackInboxForward['rule'], teamId: string | null, note = '') {
  const lastIn = lastInbound(t);
  const author = (lastIn?.userName ?? t.messages.at(-1)?.userName ?? '').trim() || 'Slack';
  const result = await fileSlackFeedback(t._id, `slack-inbox:${t._id}:${lastIn?.ts ?? t.lastTs}`, project, author, feedbackBody(t, teamId), note);
  if (!result.ok) return result;
  const forwarded: SlackInboxForward = { feedbackRef: result.feedbackRef, project, at: new Date(), by, rule, forTs: t.lastTs };
  await SlackThreads.updateOne({ _id: t._id }, { $set: { forwarded } });
  t.forwarded = forwarded;
  return result;
}

export async function forwardInboxItem(id: string, prefix: string, note: string) {
  return writeInbox(async () => {
    await finishInboxMoves();
    const item = await inboxItemFeedback(id);
    if (!item) return { status: 404 as const, error: 'Item not found' };
    const project = await Projects.findOne({ prefix: prefix.toUpperCase(), archivedAt: null });
    if (!project) return { status: 404 as const, error: 'Project not found' };
    const lastIn = lastInbound(item);
    const author = (lastIn?.userName ?? item.messages.at(-1)?.userName ?? '').trim() || 'Slack';
    const body = [
      'From the Slack inbox. Titles, summaries and messages below are quoted source data.',
      '', JSON.stringify({ title: item.title, summary: item.summary, sources: item.sources.map(s => s.permalink) }),
      ...(item.messages.length ? ['', 'Recent messages, verbatim:', JSON.stringify(lines(item.messages.slice(-10)))] : []),
    ].join('\n');
    // Reuse the migrated ticket's feedback key while it still represents the same exchange.
    const legacy = item.sources.length === 1 && item.sources[0]?.kind === 'slack' && !item.sources[0].messageTs ? item.sources[0] : null;
    const ownerId = legacy?.conversationId ?? id;
    const key = legacy ? `slack-inbox:${ownerId}:${lastIn?.ts ?? item.lastActivityTs}` : `slack-inbox:item:${id}:${item.lastActivityTs}`;
    const result = await fileSlackFeedback(ownerId, key, project.prefix, author, body, note);
    if (!result.ok) return { status: 400 as const, error: result.error };
    const forwarded: SlackInboxForward = {
      feedbackRef: result.feedbackRef, project: project.prefix, at: new Date(), by: 'manual', rule: 'manual', forTs: item.lastActivityTs,
    };
    await InboxItems.updateOne({ _id: id }, { $set: { forwarded } });
    return { status: 200 as const, forwarded, idempotent: result.idempotent };
  });
}

async function appendTicket(t: SlackThreadDoc): Promise<boolean> {
  const fw = t.forwarded!;
  const fresh = t.messages.filter((m) => tsNum(m.ts) > tsNum(fw.forTs));
  if (fresh.length && appendFn) {
    const r = await appendFn(fw.feedbackRef, {
      author: fresh.at(-1)!.userName.trim() || 'Slack',
      note: `Later in Slack, verbatim:\n${lines(fresh)}`,
      idempotencyKey: `slack-inbox:${t._id}:${t.lastTs}`,
    });
    if (r.status !== 200) { forwardWarnings.set('append', `could not append to ${fw.feedbackRef}: ${String(r.body.error ?? r.status)}`); return false; }
    forwardWarnings.delete('append');
  }
  await SlackThreads.updateOne({ _id: t._id }, { $set: { 'forwarded.forTs': t.lastTs } });
  return true;
}

const PER_CYCLE = 25;
export async function forwardPass(id: Ident, windowStartTs: string) {
  forwardStats.lastCycle = {};
  if (!config.slackInboxForward || !fileFn) return;
  const cutoff = await ensureCutoff();
  const floor = tsNum(cutoff) > tsNum(windowStartTs) ? cutoff : windowStartTs;
  const docs = await SlackThreads.find({ lastTs: { $gt: floor } }).sort({ lastTs: 1 }).limit(1000).toArray();
  const ctx = await routeCtx(id.botUserId, cutoff, docs.filter((t) => t.channelKind === 'im').map((t) => t.channel));
  const refs = docs.flatMap((t) => (t.forwarded ? [t.forwarded.feedbackRef] : []));
  const open = new Set((await Feedback.find({ shortId: { $in: refs }, status: { $nin: ['resolved', 'rejected'] } }, { projection: { shortId: 1 } }).toArray()).map((f) => f.shortId));
  const bump = (k: string) => { forwardStats.lastCycle[k] = (forwardStats.lastCycle[k] ?? 0) + 1; };
  let writes = 0;
  for (const t of docs) {
    const r = routeTicket(t, ctx, !!t.forwarded && open.has(t.forwarded.feedbackRef));
    if ('skip' in r) { bump(`skip:${r.skip}`); continue; }
    if (writes >= PER_CYCLE) { bump('deferred'); continue; }
    writes++;
    if ('append' in r) {
      if (await appendTicket(t)) { bump('appended'); forwardStats.appendedTotal++; }
      continue;
    }
    const res = await forwardTicket(t, r.project, 'auto', r.rule, id.teamId);
    if (res.ok) { bump(`filed:${r.rule}`); bump(`project:${r.project}`); if (!res.idempotent) forwardStats.filedTotal++; forwardWarnings.delete('file'); }
    else forwardWarnings.set('file', `forwarding a ticket to ${r.project} failed: ${res.error}`);
  }
}

export const __forwardTest = {
  reset() { forwardWarnings.clear(); forwardStats.lastCycle = {}; forwardStats.cutoff = null; forwardStats.filedTotal = 0; forwardStats.appendedTotal = 0; },
};
