import type { Context } from 'hono';
import { createHash, randomUUID } from 'node:crypto';
import { config, InboxItems, Projects, SlackInboxMeta, SlackThreads, Tasks } from '@darbar/core';
import type { InboxItemDoc, InboxItemSource, InboxSlackSource, SlackInboxMessage, SlackInboxState, SlackThreadDoc, Task } from '@darbar/core';

import { reviewPrs, validTriage } from './slack-triage';
import { itemTurn, waitingReleased } from './desk-turn';
import { addSource, collapseItemSources, isGabbarReceipt, mentionSources, sourceKey } from './item-sources';
import { MENTION_CHANNEL, MENTION_USER, resolveDirectory } from './slack-directory';
import type { DirChannel, DirUser } from './slack-directory';

const inboxPath = new URL('../web/inbox.html', import.meta.url);
export async function inboxPage(c: Context) {
  if (c.req.header('x-forwarded-host') !== undefined) return c.text('the Slack inbox is local only', 403);
  return c.html(await Bun.file(inboxPath).text());
}

export const ITEM_ID = /^[a-f0-9]{32}$/;
export const itemKey = (...parts: string[]) => createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 32);
const newestTs = (a: string, b: string) => Number(a) >= Number(b) ? a : b;
const conflict = { status: 409 as const, error: 'This item changed. Refresh and try again.' };
const missing = { status: 404 as const, error: 'Item not found' };
const activeItem = { mergedInto: { $exists: false } } as const;

// Only hold this queue while applying changes, never while invoking the triage model.
let writes: Promise<unknown> = Promise.resolve();
export function writeInbox<T>(fn: () => Promise<T>): Promise<T> {
  const next = writes.then(fn);
  writes = next.catch(() => {});
  return next;
}

export function slackSource(t: SlackThreadDoc, all: SlackInboxMessage[] = t.messages, complete = true): InboxSlackSource {
  const messages = all.filter(m => !isGabbarReceipt(m));
  const fromTs = messages[0]?.ts ?? t.threadTs ?? t.lastTs;
  const toTs = messages.at(-1)?.ts ?? t.lastTs;
  const messageTs = messages.map(m => m.ts);
  const reviews = complete ? reviewPrs({ messages, messageCount: messages.length }, '') : [];
  return {
    kind: 'slack',
    id: itemKey(t._id, ...messageTs),
    conversationId: t._id, channel: t.channel, threadTs: t.threadTs,
    fromTs, toTs, messageTs, sourceMessages: messages, ...(reviews.length ? { reviewPrs: reviews } : {}),
    permalink: `https://app.slack.com/archives/${t.channel}/p${fromTs.replace('.', '')}${t.threadTs && t.threadTs !== fromTs ? `?thread_ts=${t.threadTs}` : ''}`,
    label: t.channelName || (t.threadTs ? 'Slack thread' : 'Slack DM'),
    participantIds: [...new Set([...t.participants.map(p => p.id), ...messages.flatMap(m => m.user && !m.via ? [m.user] : [])])],
  };
}

export function retainInboxMessages(messages: SlackInboxMessage[], through: string | null) {
  const firstUnread = messages.findIndex(m => Number(m.ts) > Number(through ?? 0));
  const read = firstUnread === -1 ? messages.length : firstUnread;
  return messages.slice(Math.min(Math.max(0, messages.length - 30), read));
}

/** every stored message that belongs to the item's Slack sources, receipts excluded */
export function itemMessages(doc: Pick<InboxItemDoc, 'sources'>, threads: Map<string, SlackInboxMessage[]>) {
  const seen = new Map<string, SlackInboxMessage>();
  for (const s of doc.sources) {
    if (s.kind !== 'slack') continue;
    for (const m of [...(s.sourceMessages ?? []), ...(threads.get(s.conversationId) ?? []), ...(s.gabbarMessage ? [s.gabbarMessage] : [])]) {
      if (!isGabbarReceipt(m) && sourceContains(s, m.ts)) seen.set(`${s.channel}:${m.ts}`, m);
    }
  }
  return [...seen.values()].sort((a, b) => Number(a.ts) - Number(b.ts));
}

/** DAR-506: the item's sources plus a source for every PR and Linear issue its messages link, except ones moved away (DAR-536). Pure. */
export function withMentionSources(doc: Pick<InboxItemDoc, 'sources' | 'suppressedKeys'>, threads: Map<string, SlackInboxMessage[]>) {
  let sources = doc.sources;
  const suppressed = new Set(doc.suppressedKeys ?? []);
  for (const link of mentionSources(itemMessages(doc, threads).map(m => m.text))) {
    if (!suppressed.has(sourceKey(link))) sources = addSource(sources, link).sources;
  }
  return { sources, added: sources.length - doc.sources.length };
}

/** Call inside writeInbox after messages join an item. Never touches Slack or GitHub. */
export async function syncMentionSources(id: string) {
  const doc = await InboxItems.findOne({ _id: id });
  if (!doc) return 0;
  const { sources, added } = withMentionSources(doc, await conversations([doc]));
  if (added) await InboxItems.updateOne({ _id: id }, { $set: { sources } });
  return added;
}

type SourceUpdate = { set?: Partial<InboxItemDoc>; unset?: Record<string, ''>; max?: { lastActivityTs: string } };
/**
 * Add a source to an item, folding it into the source for the same thread (DAR-493). A source the item
 * already holds, as a survivor or folded in earlier, changes nothing, so retries stay no-ops. Call inside writeInbox.
 */
export async function joinSource(id: string, source: InboxItemSource, update: SourceUpdate = {}) {
  const doc = await InboxItems.findOne({ _id: id }, { projection: { sources: 1 } });
  if (!doc) return false;
  const { sources, changed } = addSource(doc.sources, source);
  if (!changed) return false;
  await InboxItems.updateOne({ _id: id }, {
    $set: { ...update.set, sources },
    ...(update.unset ? { $unset: update.unset } : {}),
    ...(update.max ? { $max: update.max } : {}),
  });
  return true;
}

/**
 * DAR-529: every open or closed item that holds a Slack thread, open ones first, newest first. A copied source lets one thread live on
 * several items, so a message in it joins them all. A DM stream is not a thread and has no owners.
 */
export async function threadOwners(conversationId: string) {
  if (conversationId.endsWith(':dm')) return [];
  const owners = await InboxItems.find({ ...activeItem, 'sources.conversationId': conversationId }).toArray();
  return owners.sort((x, y) => Number(x.state === 'done') - Number(y.state === 'done') || Number(y.lastActivityTs) - Number(x.lastActivityTs));
}

/**
 * DAR-529: move a source from one item to another, or copy it (the thread then lives on both). The source folds into the target's source
 * for the same key. A move never takes an item's last source. Returns the id the source has on the target.
 */
export function transferSource(fromRef: string, sourceId: string, targetRef: string, mode: 'move' | 'copy') {
  return writeInbox(async () => {
    await finishInboxMoves();
    const from = await findInboxItem(fromRef);
    const to = await findInboxItem(targetRef);
    if (!from || from.mergedInto || !to || to.mergedInto) return missing;
    if (from._id === to._id) return { status: 400 as const, error: 'Choose another item' };
    const source = from.sources.find(s => s.id === sourceId || ('absorbedIds' in s && !!s.absorbedIds?.includes(sourceId)));
    if (!source) return { status: 404 as const, error: 'Source not found on this item' };
    if (mode === 'move' && from.sources.length < 2) return { status: 400 as const, error: 'An item needs at least one source' };
    // a copy gets its own id so ids stay unique per source; a retry of the same copy is a no-op through absorbedIds
    const incoming: InboxItemSource = mode === 'copy' ? { ...source, id: itemKey('copy', to._id, source.id) } : source;
    const key = sourceKey(incoming);
    // DAR-536: folded = the target already held this thread or PR; the result is its own source, never an undoable copy
    const copyRetry = mode === 'copy' && !!to.copies?.some(c => c.key === key && c.sourceId === incoming.id);
    const folded = !copyRetry && to.sources.some(s => sourceKey(s) === key);
    const joined = addSource(to.sources, incoming);
    const landed = joined.sources.find(s => sourceKey(s) === key)!;
    const last = (sources: InboxItemSource[], fallback: string) => laterSourceTs(sources, fallback);
    await InboxItems.updateOne({ _id: to._id }, {
      $set: { sources: joined.sources, lastActivityTs: newestTs(to.lastActivityTs, source.kind === 'slack' ? source.toTs : to.lastActivityTs) },
      // Raj bringing a source here lifts a mention suppression from an earlier move away
      $pull: { suppressedKeys: key },
    });
    if (mode === 'copy' && !folded && !copyRetry) {
      await InboxItems.updateOne({ _id: to._id }, { $push: { copies: { key, sourceId: landed.id, from: from._id, at: new Date() } } });
    }
    if (mode === 'move') {
      const rest = from.sources.filter(s => s !== source);
      const draftMoves = from.replyDraft?.sourceId === source.id || (source.kind === 'slack' && !!from.replyDraft && source.absorbedIds?.includes(from.replyDraft.sourceId));
      await InboxItems.updateOne({ _id: from._id }, {
        $set: { sources: rest, lastActivityTs: last(rest, from.lastActivityTs) },
        $addToSet: { suppressedKeys: key }, $pull: { copies: { key } },
        ...(draftMoves ? { $unset: { replyDraft: '', undo: '' } } : { $unset: { undo: '' } }),
      });
      if (draftMoves && from.replyDraft && !to.replyDraft) await InboxItems.updateOne({ _id: to._id }, { $set: { replyDraft: { ...from.replyDraft, sourceId: landed.id } } });
    }
    console.log('audit desk-source ' + JSON.stringify({ kind: mode, from: from._id, to: to._id, source: landed.id, key, folded, at: new Date().toISOString() }));
    return { status: 200 as const, mode, itemId: from._id, targetId: to._id, sourceId: landed.id, folded };
  });
}

/** Undo of a copy: drop a source from an item that another item also holds. Never the last source, never the only copy of a thread. */
export function removeCopiedSource(itemRef: string, sourceId: string) {
  return writeInbox(async () => {
    await finishInboxMoves();
    const item = await findInboxItem(itemRef);
    if (!item || item.mergedInto) return missing;
    const source = item.sources.find(s => s.id === sourceId || ('absorbedIds' in s && !!s.absorbedIds?.includes(sourceId)));
    if (!source) return { status: 404 as const, error: 'Source not found on this item' };
    if (item.sources.length < 2) return { status: 400 as const, error: 'An item needs at least one source' };
    const key = sourceKey(source);
    // DAR-536: only a source this item gained by a copy; a thread it held before (a copy folded into it) stays
    if (!item.copies?.some(c => c.key === key)) {
      return { status: 409 as const, error: 'Only a copied source can be removed; move it to another item instead' };
    }
    const rest = item.sources.filter(s => s !== source);
    const draftGoes = !!item.replyDraft && (item.replyDraft.sourceId === source.id || ('absorbedIds' in source && !!source.absorbedIds?.includes(item.replyDraft.sourceId)));
    await InboxItems.updateOne({ _id: item._id }, {
      $set: { sources: rest, lastActivityTs: laterSourceTs(rest, item.lastActivityTs) }, $pull: { copies: { key } },
      $unset: { undo: '', ...(draftGoes ? { replyDraft: '' } : {}) },
    });
    console.log('audit desk-source ' + JSON.stringify({ kind: 'remove', from: item._id, source: source.id, key, at: new Date().toISOString() }));
    return { status: 200 as const, itemId: item._id, sourceId: source.id };
  });
}

type LegacyTicket = { ticket: SlackThreadDoc; state: SlackInboxState; closedAt: Date | null; taskDone: boolean };
export async function migrateInboxItems(visibleTickets: () => Promise<LegacyTicket[]>) {
  const marker = 'inbox-items:migrated';
  if (await SlackInboxMeta.findOne({ _id: marker })) return;
  for (const { ticket: t, state: legacyState, closedAt, taskDone } of await visibleTickets()) {
    const verdict = validTriage(t);
    const state = legacyState === 'needs_reply' ? 'needs_you' : legacyState;
    const closedBy = state !== 'done' ? null
      : taskDone ? 'orchestrator'
      : Number(t.closedAtTs) >= Number(t.lastTs) || verdict?.source === 'reaction' ? 'migration'
      : verdict?.source === 'pr_state' ? 'merge' : 'noise';
    const id = itemKey('legacy', t._id);
    const source = slackSource(t, t.messages, t.messages.length === t.messageCount);
    if (t.channelKind === 'im' || t.channelKind === 'mpim') source.conversationId = t.channel + ':dm';
    const doc: InboxItemDoc = {
      _id: id, title: t.title || 'Slack conversation', summary: t.title || '',
      state, why: taskDone ? 'Linked task completed' : Number(t.closedAtTs) >= Number(t.lastTs) ? 'You marked it done'
        : Number(t.reopenedAtTs) >= Number(t.lastTs) ? 'You reopened it'
        : verdict ? verdict.why || verdict.reason
        : state === 'waiting' ? 'Waiting on the other participants' : 'You received the latest message',
      project: t.project ?? null, taskRef: t.taskRef ?? null,
      manualRouting: t.projectSource === 'manual', sources: [source],
      lastActivityTs: t.lastTs, closedAt,
      closedBy, closedAtTs: t.closedAtTs, reopenedAtTs: t.reopenedAtTs,
      forwarded: t.forwarded ?? null,
    };
    await InboxItems.updateOne({ _id: id }, { $setOnInsert: doc }, { upsert: true });
  }
  for await (const t of SlackThreads.find({ itemTriage: { $exists: false } }, { projection: { lastTs: 1 } })) {
    await SlackThreads.updateOne({ _id: t._id, itemTriage: { $exists: false } }, { $set: { itemTriage: { through: t.lastTs } } });
  }
  await SlackInboxMeta.updateOne({ _id: marker }, { $setOnInsert: { value: '1' } }, { upsert: true });
}

export function sourceContains(source: InboxSlackSource, ts: string) {
  return source.messageTs?.includes(ts) ?? (Number(ts) >= Number(source.fromTs) && Number(ts) <= Number(source.toTs));
}

async function openAskRefs(docs: InboxItemDoc[]) {
  const refs = [...new Set(docs.flatMap(d => d.taskRef ? [d.taskRef] : []))];
  if (!refs.length) return new Set<string>();
  const tasks = await Tasks.find({ shortId: { $in: refs }, 'ask.askedAt': { $exists: true }, 'ask.answeredAt': null,
    status: { $nin: ['done', 'cancelled'] } } as never, { projection: { shortId: 1 } }).toArray();
  return new Set(tasks.map(t => t.shortId));
}

async function conversations(items: InboxItemDoc[]) {
  const ids = [...new Set(items.flatMap(t => t.sources.flatMap(s => s.kind === 'slack' ? [s.conversationId] : [])))];
  return new Map((await SlackThreads.find({ _id: { $in: ids } }, { projection: { messages: 1 } }).toArray()).map(t => [t._id, t.messages]));
}

export function slackMessageLink(source: InboxSlackSource, ts: string) {
  const thread = source.threadTs && source.threadTs !== ts ? '?thread_ts=' + source.threadTs : '';
  return 'https://app.slack.com/archives/' + source.channel + '/p' + ts.replace('.', '') + thread;
}

function presentItem(doc: InboxItemDoc, threads = new Map<string, SlackInboxMessage[]>(), includeDraft = false, openAsks = new Set<string>(), detail = false) {
  const { _id, undo, move, mergedInto, splitFrom, manualRouting, replyDraft, waitingOn: _waitingOn,
    decisions, pendingSignals, decideTries: _tries, copies: _copies, suppressedKeys: _suppressed, prSignaledFor: _prSignaled, ...item } = doc;
  const messages = new Map<string, SlackInboxMessage & { sourceId: string }>();
  const intake = new Set<string>();
  for (const s of doc.sources) {
    if (s.kind !== 'slack') continue;
    const intakeTs = new Set([...(s.intakeTs ?? []), ...(s.gabbarMessage ? [s.gabbarMessage.ts] : [])]);
    for (const m of [...(s.sourceMessages ?? []), ...(threads.get(s.conversationId) ?? []), ...(s.gabbarMessage ? [s.gabbarMessage] : [])]) {
      if (isGabbarReceipt(m) || !sourceContains(s, m.ts)) continue;
      const key = `${s.channel}:${m.ts}`;
      messages.set(key, { ...messages.get(key), ...m, sourceId: s.id });
      if (intakeTs.has(m.ts)) intake.add(key);
    }
  }
  const sorted = [...messages.entries()].sort((a, b) => Number(a[1].ts) - Number(b[1].ts));
  const askOpen = !!doc.taskRef && openAsks.has(doc.taskRef);
  const { turn, why: turnWhy, waitingOn } = itemTurn(doc, sorted.map(([key, m]) => ({ ...m, intake: intake.has(key) })), config.gabbarOwnerId, askOpen);
  // DAR-521: the living summary is what the Desk shows as `summary`; the ask summary triage stored stays as `askSummary`
  const { aiSummary, aiBasis, aiAt, ...rest } = item;
  return { ...rest, ...(aiSummary ? { summary: aiSummary, askSummary: item.summary } : { askSummary: item.summary }),
    // a closed item has nobody to act next, whatever it was last written with
    ...(doc.state === 'done' && doc.nextOwner ? { nextOwner: 'none' } : {}),
    ...(aiAt ? { summaryAt: aiAt.toISOString() } : {}), orchestrator: item.project, turn, turnWhy, needsYou: turn === 'you',
    waitingOn: waitingOn ? { who: waitingOn.who, userId: waitingOn.userId, since: waitingOn.since } : null,
    ...(askOpen ? { openAsk: doc.taskRef } : {}),
    ...(includeDraft && replyDraft ? { replyDraft } : {}),
    // DAR-537: the decision log and pending signals are the item's activity, served on the item read only
    ...(detail ? { decisions: decisions ?? [], pendingSignals: pendingSignals ?? [] } : {}), sources: item.sources.map(source => {
    if (source.kind !== 'slack') return source;
    const { gabbarMessage, sourceMessages, intakeTs, absorbedIds, messageTs, ...link } = source;
    return { ...link, messageCount: messageTs?.length ?? sorted.filter(([, m]) => m.sourceId === source.id).length };
  }), id: _id, messages: sorted.map(([, m]) => m) };
}
type Presented = ReturnType<typeof presentItem>;

/**
 * DAR-493: every message carries author {id, name, avatarUrl}; the item carries `users` and `channels`
 * maps keyed by Slack id so the client can turn <@U..> and <#C..> in text into names. Local Desk API only.
 */
async function decorate(items: Presented[]) {
  const userIds = new Set<string>();
  const channelIds = new Set<string>();
  for (const it of items) for (const m of it.messages) {
    if (m.user) userIds.add(m.user);
    for (const [, id] of m.text.matchAll(MENTION_USER)) userIds.add(id!);
    for (const [, id] of m.text.matchAll(MENTION_CHANNEL)) channelIds.add(id!);
  }
  const dir = await resolveDirectory(userIds, channelIds);
  return items.map(it => {
    const users: Record<string, DirUser> = {};
    const channels: Record<string, DirChannel> = {};
    const stored = new Map(it.messages.flatMap(m => m.user && m.userName && m.userName !== m.user ? [[m.user, m.userName] as const] : []));
    const messages = it.messages.map(m => {
      const known = m.user ? dir.users[m.user] : undefined;
      const name = (m.user ? stored.get(m.user) : null) || m.userName?.trim() || known?.name || m.user || 'Slack app';
      const author = { id: m.user ?? null, name, avatarUrl: known?.avatarUrl ?? null };
      return { ...m, author };
    });
    for (const m of it.messages) {
      if (m.user && dir.users[m.user]) users[m.user] = dir.users[m.user]!;
      else if (m.user && stored.get(m.user)) users[m.user] = { name: stored.get(m.user)!, avatarUrl: null };
      for (const [, id] of m.text.matchAll(MENTION_USER)) if (dir.users[id!]) users[id!] = dir.users[id!]!;
      for (const [, id] of m.text.matchAll(MENTION_CHANNEL)) if (dir.channels[id!]) channels[id!] = dir.channels[id!]!;
    }
    return { ...it, messages, users, channels };
  });
}

async function presentOne(doc: InboxItemDoc) {
  const [threads, asks] = await Promise.all([conversations([doc]), openAskRefs([doc])]);
  return (await decorate([presentItem(doc, threads, false, asks, true)]))[0]!;
}

export async function listInboxItems(project: string | null, includeDraft = false) {
  const [docs, projects] = await Promise.all([
    InboxItems.find({ ...activeItem, ...(project ? { project } : {}) }).sort({ lastActivityTs: -1 }).limit(2000).toArray(),
    Projects.find({ archivedAt: null }, { projection: { prefix: 1, name: 1, capId: 1 } }).sort({ rank: 1, createdAt: -1 }).toArray(),
  ]);
  const [threads, asks] = await Promise.all([conversations(docs), openAskRefs(docs)]);
  const orchestrators = projects.map(({ prefix, name, capId }) => ({ prefix, name, capId }));
  return { items: await decorate(docs.map(d => presentItem(d, threads, includeDraft, asks))), projects: orchestrators, orchestrators };
}

export function taskStateForItem(task: Task): Partial<InboxItemDoc> {
  const status = task.status;
  const closed = status === 'done';
  const review = status === 'in_review' || status === 'qa';
  const attention = review || status === 'cancelled';
  return {
    state: closed ? 'done' : attention ? 'needs_you' : 'with_orchestrator',
    why: closed ? `${task.shortId} completed`
      : review ? `Review shipped work on ${task.shortId}`
      : status === 'cancelled' ? `${task.shortId} cancelled${task.blocker || task.notes ? ': ' + (task.blocker || task.notes) : ''}`
      : `${task.shortId} is ${status.replaceAll('_', ' ')}`,
    closedBy: closed ? 'orchestrator' : null,
    closedAt: closed ? task.updatedAt : null,
    closedAtTs: null,
    reopenedAtTs: null,
  };
}

type ItemPatch = { done?: string; project?: string | null; taskRef?: string | null; expectedLastTs?: string; undoToken?: string; byRaj?: boolean; reason?: string };
export async function patchInboxItem(id: string, body: ItemPatch) {
  return writeInbox(async () => {
    await finishInboxMoves();
    const doc = await InboxItems.findOne({ _id: id, ...activeItem });
    if (!doc) return missing;
    if (body.expectedLastTs !== undefined && body.expectedLastTs !== doc.lastActivityTs) return conflict;
    // DAR-540: only Raj's own Desk click records a manual Done/Reopen ('owner'); a script, agent or MCP call becomes a signal for the decision
    if (!body.byRaj && (body.done !== undefined || body.undoToken !== undefined)) {
      if (body.done !== undefined && body.done !== 'true' && body.done !== 'false') return { status: 400 as const, error: 'done must be "true" or "false"' };
      const asked = body.undoToken !== undefined ? 'undo the last change' : body.done === 'true' ? 'close it' : 'reopen it';
      const { signalItem } = await import('./item-decide');
      await signalItem(id, 'event', `A script or agent (not your Desk click) asked to ${asked}${body.reason ? ': ' + body.reason.slice(0, 200) : ''}`);
      console.log('audit desk-state-request ' + JSON.stringify({ id, asked, at: new Date().toISOString() }));
      return { status: 202 as const, item: { ...await presentOne(doc), queued: true } };
    }
    const now = new Date();
    const set: Partial<InboxItemDoc> = {};
    let undoToken: string | undefined;
    if (body.undoToken !== undefined) {
      if (body.done !== undefined || body.project !== undefined || body.taskRef !== undefined) {
        return { status: 400 as const, error: 'Undo must be requested on its own' };
      }
      if (!doc.undo || doc.undo.token !== body.undoToken || doc.undo.expiresAt <= now) return conflict;
      const { state, why, reopenedAtTs } = doc.undo;
      Object.assign(set, { state, why, reopenedAtTs, closedAt: null, closedAtTs: null, closedBy: null });
    } else if (body.done !== undefined) {
      if (body.project !== undefined || body.taskRef !== undefined) {
        return { status: 400 as const, error: 'Update state and routing separately' };
      }
      if (body.done !== 'true' && body.done !== 'false') return { status: 400 as const, error: 'done must be "true" or "false"' };
      if (body.done === 'true' && doc.state !== 'done') {
        undoToken = randomUUID();
        Object.assign(set, {
          state: 'done', why: 'You marked it done', closedAt: now, closedAtTs: doc.lastActivityTs, closedBy: 'owner',
          undo: { token: undoToken, expiresAt: new Date(now.getTime() + 60_000), state: doc.state, why: doc.why, reopenedAtTs: doc.reopenedAtTs ?? null },
        });
      } else if (body.done === 'false') {
        Object.assign(set, {
          state: 'needs_you', why: 'You reopened it', closedAt: null, closedAtTs: null, closedBy: null, reopenedAtTs: doc.lastActivityTs,
        });
      }
    }
    if (body.project !== undefined || body.taskRef !== undefined) {
      const project = body.project === undefined ? doc.project : body.project?.trim().toUpperCase() || null;
      const taskRef = body.taskRef === undefined ? (project === doc.project ? doc.taskRef : null) : body.taskRef?.trim().toUpperCase() || null;
      const linkedTask = taskRef ? await Tasks.findOne({ shortId: taskRef }) : null;
      if (taskRef && !linkedTask) return { status: 404 as const, error: 'Task not found' };
      const linkedProject = project || linkedTask
        ? await Projects.findOne({ archivedAt: null, ...(project ? { prefix: project } : { _id: linkedTask!.projectId }) })
        : null;
      if ((project || linkedTask) && !linkedProject) return { status: 404 as const, error: 'Project not found' };
      if (linkedTask && !linkedTask.projectId.equals(linkedProject?._id)) return { status: 400 as const, error: 'Task belongs to a different project' };
      if (body.project === null && taskRef) return { status: 400 as const, error: 'A linked task requires its project' };
      Object.assign(set, { project: linkedProject?.prefix ?? null, taskRef, manualRouting: true });
      const state = set.state ?? doc.state;
      if (set.state === undefined && state !== 'done') {
        if (linkedTask) Object.assign(set, taskStateForItem(linkedTask));
        else if (state === 'with_orchestrator' || state === 'needs_routing' || (state === 'needs_you' && !!doc.project && !linkedProject)) {
          set.state = linkedProject ? 'needs_you' : 'needs_routing';
        }
      }
    }
    if (!Object.keys(set).length) return { status: 200 as const, item: await presentOne(doc) };
    const updated = await InboxItems.findOneAndUpdate({ _id: id, ...activeItem }, {
      $set: set, ...(undoToken ? {} : { $unset: { undo: '' } }),
    }, { returnDocument: 'after' });
    return updated ? { status: 200 as const, item: { ...await presentOne(updated), ...(undoToken ? { undoToken } : {}) } } : conflict;
  });
}

function laterSourceTs(sources: InboxItemSource[], fallback: string) {
  const slack = sources.filter(s => s.kind === 'slack');
  return slack.length ? slack.reduce((last, s) => newestTs(last, s.toTs), slack[0]!.toTs) : fallback;
}

// Mongo can run standalone. Record each move on the origin before writing the destination so a
// restart can finish a partial move, and use the same destination and source IDs on every retry.
export async function finishInboxMoves() {
  for await (const from of InboxItems.find({ 'move.targetId': { $exists: true } })) {
    const move = from.move!;
    if (move.kind === 'merge') {
      const into = await InboxItems.findOne({ _id: move.targetId, ...activeItem });
      if (!into) throw new Error('Inbox merge destination missing');
      const { sources, idMap } = collapseItemSources([...into.sources, ...from.sources]);
      const draft = from.replyDraft && !into.replyDraft
        ? { ...from.replyDraft, sourceId: idMap.get(from.replyDraft.sourceId) ?? from.replyDraft.sourceId } : null;
      const carryTask = !!from.taskRef && !into.taskRef;
      const keepOwnerDecision = into.closedBy === 'owner' || into.state === 'waiting' || into.replyDraft?.outcome === 'needs_clarification';
      const reopen = !keepOwnerDecision && into.state === 'done' && from.state !== 'done';
      await InboxItems.updateOne({ _id: into._id }, {
        $set: {
          sources, lastActivityTs: newestTs(into.lastActivityTs, from.lastActivityTs),
          ...(draft ? { replyDraft: draft } : {}),
          ...(from.waitingOn && !into.waitingOn ? { waitingOn: from.waitingOn } : {}),
          // DAR-536: a source either side moved away stays away, unless the merged item now holds it
          ...(from.suppressedKeys?.length || into.suppressedKeys?.length ? { suppressedKeys: [...new Set([...(into.suppressedKeys ?? []), ...(from.suppressedKeys ?? [])])]
            .filter(k => !sources.some(src => sourceKey(src) === k)) } : {}),
          ...(reopen ? { state: from.state === 'waiting' ? 'waiting' : into.taskRef ? 'with_orchestrator' : into.project ? 'needs_you' : 'needs_routing',
            why: from.why, closedAt: null, closedAtTs: null, closedBy: null } : {}),
          ...(carryTask ? {
            taskRef: from.taskRef, project: from.project, manualRouting: from.manualRouting ?? false,
            ...(from.handoffNote ? { handoffNote: from.handoffNote } : {}),
            ...(!keepOwnerDecision ? {
              state: from.state, why: from.why, closedAt: from.closedAt, closedBy: from.closedBy,
              closedAtTs: from.closedAtTs ?? null, reopenedAtTs: from.reopenedAtTs ?? null,
              ...(from.undo && !into.undo ? { undo: from.undo } : {}),
            } : {}),
          } : {}),
        },
      });
      await InboxItems.updateOne({ _id: from._id }, { $set: { sources: [], mergedInto: into._id }, $unset: { move: '', undo: '' } });
      continue;
    }
    const source = from.sources.find(s => s.id === move.sourceId);
    if (!source) throw new Error('Inbox split source missing');
    const sourceText = (await conversations([from])).get(source.kind === 'slack' ? source.conversationId : '')?.find(m =>
      source.kind === 'slack' && sourceContains(source, m.ts) && !m.via)?.text.trim();
    const doc: InboxItemDoc = {
      _id: move.targetId, title: sourceText?.slice(0, 120) || source.label, summary: sourceText?.slice(0, 500) || from.summary,
      state: 'needs_routing', why: 'You split this source out', project: null, taskRef: null,
      sources: [source], lastActivityTs: laterSourceTs([source], from.lastActivityTs), closedAt: null, closedBy: null, splitFrom: from._id,
    };
    await InboxItems.updateOne({ _id: doc._id }, { $setOnInsert: doc }, { upsert: true });
    const sources = from.sources.filter(s => s.id !== source.id);
    await InboxItems.updateOne({ _id: from._id }, {
      $set: { sources, lastActivityTs: laterSourceTs(sources, from.lastActivityTs) }, $unset: { move: '', undo: '' },
    });
  }
}

export async function moveInboxItem(id: string, kind: 'merge' | 'split', ref: string) {
  return writeInbox(async () => {
    await finishInboxMoves();
    const from = await InboxItems.findOne({ _id: id });
    if (!from) return missing;
    const targetId = kind === 'merge' ? ref : itemKey('split', id, ref, randomUUID());
    if (kind === 'merge') {
      if (from.mergedInto === targetId) return { status: 200 as const, id: targetId };
      if (from.mergedInto) return missing;
      if (id === targetId) return { status: 400 as const, error: 'Choose another item' };
      const into = await InboxItems.findOne({ _id: targetId, ...activeItem });
      if (!into) return missing;
      if (from.taskRef && into.taskRef && from.taskRef !== into.taskRef) {
        return { status: 409 as const, error: 'Items are linked to different tasks' };
      }
    } else {
      if (from.mergedInto) return missing;
      if (!from.sources.some(s => s.id === ref)) {
        const prior = await InboxItems.findOne({ ...activeItem, splitFrom: id, 'sources.id': ref }, { projection: { _id: 1 } });
        return prior ? { status: 200 as const, id: prior._id } : { status: 404 as const, error: 'Source not found on this item' };
      }
      if (from.sources.length < 2) return { status: 400 as const, error: 'An item needs at least one source' };
    }
    await InboxItems.updateOne({ _id: id }, { $set: { move: { kind, targetId, ...(kind === 'split' ? { sourceId: ref } : {}) } } });
    await finishInboxMoves();
    return { status: 200 as const, id: targetId };
  });
}

export async function findInboxItem(id: string) {
  let doc = await InboxItems.findOne({ _id: id });
  while (doc?.mergedInto) doc = await InboxItems.findOne({ _id: doc.mergedInto });
  return doc;
}

export async function getInboxItem(id: string) {
  const doc = await findInboxItem(id);
  return doc ? presentOne(doc) : null;
}

/** DAR-540: Raj writes the matter's "done when"; the decision uses it verbatim and never replaces it. Empty hands it back to the model. */
export function setDoneWhen(id: string, text: string) {
  return writeInbox(async () => {
    await finishInboxMoves();
    const doc = await InboxItems.findOne({ _id: id, ...activeItem });
    if (!doc) return missing;
    const updated = await InboxItems.findOneAndUpdate({ _id: id, ...activeItem }, text
      ? { $set: { doneWhen: text, doneWhenBy: 'raj', doneWhenAt: new Date() }, $unset: { doneWhenStale: '' } }
      : { $unset: { doneWhen: '', doneWhenBy: '', doneWhenAt: '', doneWhenStale: '' } }, { returnDocument: 'after' });
    if (!updated) return missing;
    console.log('audit desk-done-when ' + JSON.stringify({ id, by: text ? 'raj' : 'cleared', at: new Date().toISOString() }));
    return { status: 200 as const, item: await presentOne(updated) };
  });
}

// DAR-483: Raj waits on a named person. The stored state stays; `turn` reads 'them' until that person posts.
export function setWaitingOn(id: string, who: string, userId: string | null) {
  return writeInbox(async () => {
    await finishInboxMoves();
    const doc = await InboxItems.findOne({ _id: id, ...activeItem });
    if (!doc) return missing;
    if (doc.state === 'done') return { status: 409 as const, error: 'Reopen this item before waiting on someone' };
    await InboxItems.updateOne({ _id: id, ...activeItem }, { $set: { waitingOn: { who, userId, since: new Date(), sinceTs: doc.lastActivityTs } } });
    return { status: 200 as const, id };
  });
}

export function clearWaitingOn(id: string) {
  return writeInbox(async () => {
    const res = await InboxItems.updateOne({ _id: id, ...activeItem }, { $unset: { waitingOn: '' } });
    return res.matchedCount ? { status: 200 as const, id } : missing;
  });
}

/** call with the messages just joined onto an item: a post from the awaited person releases the wait for good */
export async function releaseWaiting(id: string, messages: Pick<SlackInboxMessage, 'ts' | 'user' | 'userName' | 'via'>[]) {
  const item = await InboxItems.findOne({ _id: id, waitingOn: { $exists: true } }, { projection: { waitingOn: 1 } });
  if (item?.waitingOn && waitingReleased(item.waitingOn, messages, config.gabbarOwnerId)) {
    await InboxItems.updateOne({ _id: id }, { $unset: { waitingOn: '' } });
  }
}
