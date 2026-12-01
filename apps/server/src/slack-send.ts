import { Hono } from 'hono';
import type { Context } from 'hono';
import { config, InboxItems, SlackThreads } from '@darbar/core';
import type { InboxSlackSource, SlackInboxMessage, SlackInboxReaction } from '@darbar/core';
import { findInboxItem, getInboxItem, itemKey, itemMessages, joinSource, slackMessageLink, sourceContains, threadOwners, writeInbox } from './inbox-items';
import { signalItem } from './item-decide';
import { sourceKey } from './item-sources';
import { nameOf } from './slack-inbox';
import { onSlackFiles, readCapped, sniffImage, type Net } from './slack-files';

// DAR-504: Raj replies and reacts in Slack from the Desk, as himself (SLACK_USER_TOKEN), on an explicit click.
// This is the only code that posts as Raj. It is not reachable from MCP, Gabbar or an orchestrator: no tool wraps it,
// and the guard below wants a browser on the app's own origin.
//
//   POST   /api/desk/slack/reply     {itemId, sourceKey, text, alsoToChannel?}
//   POST   /api/desk/slack/reaction  {itemId, sourceKey, ts, name}
//   DELETE /api/desk/slack/reaction  {itemId, sourceKey, ts, name}
//   POST   /api/desk/slack/upload    {itemId, sourceKey, text?, files: [{name, type, data (base64)}]}  (DAR-546)

export const SLACK_SEND_LOCAL = 'Slack send is local only';
const MAX_TEXT = 4000;
const MAX_PER_MINUTE = 20;
const SLACK_MS = 15_000;
const TS = /^\d{6,12}\.\d{6}$/;
const CHANNEL = /^[CDG][A-Z0-9]{2,20}$/;
const REACTION = /^[a-z0-9_+-]{1,100}(?:::skin-tone-[2-6])?$/;

/** The app is served by this server; only a page on its own loopback origin may trigger a post. */
const appOrigins = () => [`http://127.0.0.1:${config.port}`, `http://localhost:${config.port}`, `http://[::1]:${config.port}`];

/** Why a request may not send, or null. Every check must hold: a custom header, JSON, our origin, same-origin fetch, and no tunnel. */
export function guardProblem(c: Context, intent: 'raj-send' | 'raj-desk' = 'raj-send'): string | null {
  if (c.req.header('x-forwarded-host') !== undefined) return SLACK_SEND_LOCAL;
  if (c.req.header('x-darbar-intent') !== intent) return 'Missing intent header';
  if (!/^application\/json(?:\s*;|$)/i.test(c.req.header('content-type') ?? '')) return 'JSON only';
  const origin = c.req.header('origin');
  if (!origin || !appOrigins().includes(origin)) return 'Origin not allowed';
  if (c.req.header('sec-fetch-site') !== 'same-origin') return 'Same-origin requests only';
  return null;
}

type SlackCall = (method: string, body: Record<string, unknown>) => Promise<{ ok: boolean; error?: string; ts?: string; message?: { user?: string } }>;
const liveSlack: SlackCall = async (method, body) => {
  const r = await fetch(`${config.slackApiBase}/${method}`, {
    method: 'POST', headers: { authorization: `Bearer ${config.slackUserToken}`, 'content-type': 'application/json; charset=utf-8' },
    body: JSON.stringify(body), signal: AbortSignal.timeout(SLACK_MS),
  });
  return await r.json().catch(() => ({ ok: false, error: `http_${r.status}` })) as Awaited<ReturnType<SlackCall>>;
};
let slackCall: SlackCall = liveSlack;
// uploads talk form-encoded to Slack and raw bytes to its pre-signed upload URL
const liveNet: Net = (url, init) => fetch(url, init);
let net: Net = liveNet;
export const __slackSendTest = {
  setSlack(fn: SlackCall | null) { slackCall = fn ?? liveSlack; sent.length = 0; },
  setNet(fn: Net | null) { net = fn ?? liveNet; sent.length = 0; },
};

const sent: number[] = [];
const overRate = () => {
  const now = Date.now();
  while (sent.length && now - sent[0]! > 60_000) sent.shift();
  if (sent.length >= MAX_PER_MINUTE) return true;
  sent.push(now);
  return false;
};
const audit = (kind: string, item: string, channel: string, ts: string, files?: number, persist?: string) =>
  console.log('audit desk-slack ' + JSON.stringify({ kind, item, channel, ts, ...(files ? { files } : {}), ...(persist ? { persist } : {}), at: new Date().toISOString() }));

const fail = (c: Context, status: 400 | 404 | 413 | 429 | 502 | 503, error: string) => c.json({ error }, status);
async function body(c: Context): Promise<Record<string, unknown> | null> {
  const b = await c.req.json().catch(() => null);
  return b && typeof b === 'object' && !Array.isArray(b) ? b as Record<string, unknown> : null;
}
const isStr = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max;

/** The item, and the Slack source the request names. Channel and thread always come from this stored source. */
async function owned(itemId: unknown, key: unknown) {
  if (!isStr(itemId, 32) || !/^[a-f0-9]{32}$/.test(itemId) || !isStr(key, 300)) return null;
  const item = await findInboxItem(itemId);
  // every source of the thread, not just the first: an older writer may have left more than one
  const all = item?.sources.filter((s): s is InboxSlackSource => s.kind === 'slack' && sourceKey(s) === key) ?? [];
  const source = all[0];
  if (!item || item.mergedInto || !source || !CHANNEL.test(source.channel)) return null;
  return { item, source, all };
}

const toggle = (reactions: SlackInboxReaction[] | undefined, name: string, user: string, on: boolean): SlackInboxReaction[] => {
  const rest = (reactions ?? []).filter(r => r.name !== name);
  const cur = (reactions ?? []).find(r => r.name === name);
  const users = on ? [...new Set([...(cur?.users ?? []), user])] : (cur?.users ?? []).filter(u => u !== user);
  return users.length ? [...rest, { name, users }] : rest;
};
export const toggleReaction = toggle;

const ownerOf = (fromSlack?: string) => fromSlack || config.gabbarOwnerId;

export const slackSend = new Hono();
slackSend.use('*', async (c, next) => {
  // switched off (the default): the routes do not exist, before any other check
  if (!config.deskSlackSend) return c.notFound();
  const problem = guardProblem(c);
  if (problem) return c.json({ error: problem }, 403);
  await next();
});

slackSend.post('/reply', async c => {
  const b = await body(c);
  if (!b) return fail(c, 400, 'body must be a JSON object');
  const text = typeof b.text === 'string' ? b.text.trim() : '';
  if (typeof b.itemId !== 'string' || typeof b.sourceKey !== 'string' || !text || text.length > MAX_TEXT || /\x00/.test(text) ||
    (b.alsoToChannel !== undefined && typeof b.alsoToChannel !== 'boolean')) {
    return fail(c, 400, `itemId and sourceKey are strings, text is 1 to ${MAX_TEXT} characters, alsoToChannel is a boolean`);
  }
  const hit = await owned(b.itemId, b.sourceKey);
  if (!hit) return fail(c, 404, 'Slack source not found on this item');
  const { item, source } = hit;
  const thread = source.threadTs && TS.test(source.threadTs) ? source.threadTs : null;
  if (b.alsoToChannel === true && !thread) return fail(c, 400, 'alsoToChannel needs a thread');
  if (!config.slackUserToken) return fail(c, 503, 'SLACK_USER_TOKEN is not set');
  if (overRate()) return fail(c, 429, 'Too many sends this minute');
  const res = await slackCall('chat.postMessage', {
    channel: source.channel, text, ...(thread ? { thread_ts: thread } : {}), ...(b.alsoToChannel === true ? { reply_broadcast: true } : {}),
  }).catch(() => ({ ok: false, error: 'unreachable' }) as Awaited<ReturnType<SlackCall>>);
  if (!res.ok || !res.ts || !TS.test(res.ts)) return fail(c, 502, 'Slack refused the message' + (/^[a-z_]{1,60}$/.test(res.error ?? '') ? `: ${res.error}` : ''));
  audit('reply', item._id, source.channel, res.ts);

  const user = ownerOf(res.message?.user);
  const message: SlackInboxMessage = { ts: res.ts, user, userName: nameOf(user) || 'Raj', text, via: 'raj' };
  await recordPosted(item._id, source, message);
  const presented = await getInboxItem(item._id);
  return c.json({
    message: presented?.messages.find(m => m.ts === res.ts) ?? message,
    turn: presented?.turn, turnWhy: presented?.turnWhy, needsYou: presented?.needsYou,
  });
});

/** Append Raj's post to the thread cache and to the item's source, then let `turn` recompute on read. */
async function recordPosted(itemId: string, source: InboxSlackSource, message: SlackInboxMessage) {
  const t = await SlackThreads.findOne({ _id: source.conversationId }, { projection: { lastTs: 1, itemTriage: 1 } });
  if (t) {
    await SlackThreads.updateOne({ _id: source.conversationId, 'messages.ts': { $ne: message.ts } }, {
      $push: { messages: { $each: [message], $slice: -30 } }, $inc: { messageCount: 1 }, $set: { lastOutboundTs: message.ts },
    });
    if (Number(message.ts) > Number(t.lastTs)) {
      await SlackThreads.updateOne({ _id: source.conversationId, lastTs: t.lastTs }, { $set: { lastTs: message.ts } });
      // everything before was triaged: do not send Raj's own reply through the model as a fresh ask
      if (t.itemTriage?.through === t.lastTs) {
        await SlackThreads.updateOne({ _id: source.conversationId, lastTs: message.ts, 'itemTriage.through': t.lastTs }, { $set: { 'itemTriage.through': message.ts } });
      }
    }
  }
  await writeInbox(async () => {
    const item = await findInboxItem(itemId);
    if (!item) return;
    // DAR-529: a thread copied onto several items shows Raj's reply on every one of them
    const holders = new Set([item._id, ...(await threadOwners(source.conversationId)).map(o => o._id)]);
    const posted: InboxSlackSource = {
      kind: 'slack', id: itemKey('desk-send', source.conversationId, message.ts), conversationId: source.conversationId, channel: source.channel,
      threadTs: source.threadTs, fromTs: message.ts, toTs: message.ts, messageTs: [message.ts], sourceMessages: [message],
      permalink: '', label: source.label, participantIds: [message.user ?? ''].filter(Boolean),
    };
    posted.permalink = slackMessageLink(posted, message.ts);
    for (const holder of holders) {
      const doc = holder === item._id ? item : await findInboxItem(holder);
      if (!doc) continue;
      const newer = Number(message.ts) > Number(doc.lastActivityTs);
      const joined = await joinSource(doc._id, posted, newer ? { set: { lastActivityTs: message.ts }, unset: { undo: '' } } : {});
      // DAR-534: Raj's reply is a signal for the central decision, never a state change by itself
      if (joined && newer) await signalItem(doc._id, 'reply', `You replied in the thread: ${message.text}`);
    }
  });
}

async function react(c: Context, on: boolean) {
  const b = await body(c);
  if (!b) return fail(c, 400, 'body must be a JSON object');
  const name = typeof b.name === 'string' ? b.name.replace(/^:|:$/g, '') : '';
  if (typeof b.itemId !== 'string' || typeof b.sourceKey !== 'string' || typeof b.ts !== 'string' || !TS.test(b.ts) || !REACTION.test(name)) {
    return fail(c, 400, 'itemId, sourceKey, ts and name are strings; ts is a Slack message ts; name is an emoji name');
  }
  const hit = await owned(b.itemId, b.sourceKey);
  if (!hit) return fail(c, 404, 'Slack source not found on this item');
  const { item, source, all } = hit;
  const thread = (await SlackThreads.findOne({ _id: source.conversationId }, { projection: { messages: 1 } }))?.messages;
  const visible = itemMessages(item, new Map(thread ? [[source.conversationId, thread]] : []))
    .find(m => m.ts === b.ts && all.some(s => sourceContains(s, m.ts)));
  if (!visible) return fail(c, 404, 'Message not found on this source');
  if (!config.slackUserToken) return fail(c, 503, 'SLACK_USER_TOKEN is not set');
  if (overRate()) return fail(c, 429, 'Too many sends this minute');
  const res = await slackCall(on ? 'reactions.add' : 'reactions.remove', { channel: source.channel, timestamp: b.ts, name })
    .catch(() => ({ ok: false, error: 'unreachable' }) as Awaited<ReturnType<SlackCall>>);
  const settled = res.ok || res.error === (on ? 'already_reacted' : 'no_reaction');
  if (!settled) return fail(c, 502, 'Slack refused the reaction' + (/^[a-z_]{1,60}$/.test(res.error ?? '') ? `: ${res.error}` : ''));
  audit(on ? 'react' : 'unreact', item._id, source.channel, b.ts);

  const owner = ownerOf();
  const reactions = toggle(visible.reactions, name, owner, on);
  await SlackThreads.updateOne({ _id: source.conversationId, 'messages.ts': b.ts }, { $set: { 'messages.$.reactions': reactions } });
  await writeInbox(async () => {
    const current = await findInboxItem(item._id);
    if (!current) return;
    let changed = false;
    const sources = current.sources.map(s => {
      if (s.kind !== 'slack' || s.conversationId !== source.conversationId || !s.sourceMessages?.some(m => m.ts === b.ts)) return s;
      changed = true;
      return { ...s, sourceMessages: s.sourceMessages.map(m => m.ts === b.ts ? { ...m, reactions } : m) };
    });
    if (changed) await InboxItems.updateOne({ _id: current._id }, { $set: { sources } });
  });
  return c.json({ ok: true, ts: b.ts, name, on, reactions });
}
slackSend.post('/reaction', c => react(c, true));
slackSend.delete('/reaction', c => react(c, false));

// DAR-546: Raj's images into the stored thread, as him. Same guard, flag, rate limit and source ownership as /reply.
const UPLOAD_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
// no repeated group: Bun's JSC returns false on long valid input for the strict form (DAR-FB-234)
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
type Upload = { name: string; type: string; bytes: Uint8Array };
const slackForm = async (method: string, params: Record<string, string>): Promise<Record<string, any>> => {
  const r = await net(`${config.slackApiBase}/${method}`, {
    method: 'POST', headers: { authorization: `Bearer ${config.slackUserToken}`, 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params).toString(), signal: AbortSignal.timeout(SLACK_MS),
  });
  return await r.json().catch(() => ({ ok: false, error: `http_${r.status}` })) as Record<string, any>;
};
const shareTs = (f: Record<string, any> | undefined, channel: string): string | null => {
  const ts = f?.shares?.public?.[channel]?.[0]?.ts ?? f?.shares?.private?.[channel]?.[0]?.ts;
  return typeof ts === 'string' && TS.test(ts) ? ts : null;
};
const slackError = (what: string, e: unknown) => what + (typeof e === 'string' && /^[a-z_]{1,60}$/.test(e) ? `: ${e}` : '');

slackSend.post('/upload', async c => {
  const cap = config.deskSlackFileMaxBytes, most = config.deskSlackUploadMaxFiles;
  const raw = await readCapped(c.req.raw.body, most * Math.ceil(cap * 4 / 3) + 64_000);
  if (!raw) return fail(c, 413, 'Upload is over the size cap');
  let b: unknown = null;
  try { b = JSON.parse(new TextDecoder().decode(raw)); } catch { /* answered below */ }
  if (!b || typeof b !== 'object' || Array.isArray(b)) return fail(c, 400, 'body must be a JSON object');
  const { itemId, sourceKey: key, text: rawText, files, alsoToChannel } = b as Record<string, unknown>;
  const text = typeof rawText === 'string' ? rawText.trim() : '';
  if (typeof itemId !== 'string' || typeof key !== 'string' || (rawText !== undefined && typeof rawText !== 'string') || text.length > MAX_TEXT || /\x00/.test(text)) {
    return fail(c, 400, `itemId and sourceKey are strings, text is up to ${MAX_TEXT} characters`);
  }
  if (alsoToChannel !== undefined) return fail(c, 400, 'Images post in the thread only');
  if (!Array.isArray(files) || !files.length || files.length > most) return fail(c, 400, `files is 1 to ${most} images`);
  const uploads: Upload[] = [];
  for (const f of files as unknown[]) {
    const { name, type, data } = (f && typeof f === 'object' ? f : {}) as Record<string, unknown>;
    if (!isStr(name, 200) || /[\x00-\x1f]/.test(name) || typeof type !== 'string' || !UPLOAD_TYPES.has(type) || !isStr(data, Infinity) || data.length % 4 !== 0 || !BASE64.test(data)) {
      return fail(c, 400, 'each file is {name, type, data}: a png, jpeg, gif or webp image, base64');
    }
    const bytes = new Uint8Array(Buffer.from(data, 'base64'));
    if (bytes.length > cap) return fail(c, 413, `Each image is at most ${cap} bytes`);
    if (sniffImage(bytes) !== type) return fail(c, 400, `${type} does not match the file's bytes`);
    uploads.push({ name, type, bytes });
  }
  const hit = await owned(itemId, key);
  if (!hit) return fail(c, 404, 'Slack source not found on this item');
  const { item, source } = hit;
  const thread = source.threadTs && TS.test(source.threadTs) ? source.threadTs : null;
  if (!config.slackUserToken) return fail(c, 503, 'SLACK_USER_TOKEN is not set');
  if (overRate()) return fail(c, 429, 'Too many sends this minute');

  const ids: string[] = [];
  try {
    for (const u of uploads) {
      const slot = await slackForm('files.getUploadURLExternal', { filename: u.name, length: String(u.bytes.length) });
      if (!slot.ok || !onSlackFiles(slot.upload_url) || typeof slot.file_id !== 'string' || !/^F[A-Z0-9]{2,20}$/.test(slot.file_id)) {
        return fail(c, 502, slackError('Slack refused the upload', slot.error));
      }
      // pre-signed: the token never goes here
      const put = await net(String(slot.upload_url), { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: u.bytes, signal: AbortSignal.timeout(SLACK_MS) });
      if (put.status !== 200) return fail(c, 502, 'Slack refused the upload');
      ids.push(slot.file_id);
    }
    const done = await slackForm('files.completeUploadExternal', {
      files: JSON.stringify(ids.map((id, i) => ({ id, title: uploads[i]!.name }))), channel_id: source.channel,
      ...(thread ? { thread_ts: thread } : {}), ...(text ? { initial_comment: text } : {}),
    });
    if (!done.ok) return fail(c, 502, slackError('Slack refused the upload', done.error));
    let ts = shareTs(Array.isArray(done.files) ? done.files[0] : undefined, source.channel);
    // shares can lag the complete call; one look before leaving it to the sync
    if (!ts) ts = shareTs((await slackForm('files.info', { file: ids[0]! }).catch(() => null))?.file, source.channel);
    // Slack accepted the post from here on: nothing below may turn into a failure the composer would retry
    if (!ts) { audit('upload', item._id, source.channel, '', ids.length); return c.json({ message: null }); }
    const user = ownerOf();
    const message: SlackInboxMessage = {
      ts, user, userName: nameOf(user) || 'Raj', text: text || uploads.map(u => `[file: ${u.name}]`).join(' '), via: 'raj',
      files: uploads.map((u, i) => ({ id: ids[i]!, name: u.name, mimetype: u.type, size: u.bytes.length })),
    };
    try {
      await recordPosted(item._id, source, message);
      const presented = await getInboxItem(item._id);
      audit('upload', item._id, source.channel, ts, ids.length);
      return c.json({
        message: presented?.messages.find(m => m.ts === ts) ?? message,
        turn: presented?.turn, turnWhy: presented?.turnWhy, needsYou: presented?.needsYou,
      });
    } catch {
      audit('upload', item._id, source.channel, ts, ids.length, 'failed');
      return c.json({ message: null, warning: 'Posted to Slack, but the Desk could not save it yet. It appears after the next sync; do not send again.' });
    }
  } catch {
    return fail(c, 502, 'Slack could not be reached');
  }
});
