import { Hono } from 'hono';
import { config, SlackThreads } from '@darbar/core';
import type { SlackInboxFile } from '@darbar/core';
import { findInboxItem, itemMessages } from './inbox-items';

// DAR-546: Slack images on the Desk. Messages store file metadata only; the bytes come through
//   GET /api/desk/slack-file/:itemId/:fileId
// local only, for a file of a message the item already holds, images only (never svg), capped at DESK_SLACK_FILE_MAX_BYTES.
// The token goes in a header to slack.com and files.slack.com, never into a URL or a response.

export const SLACK_FILE_LOCAL = 'Slack files are local only';
const SLACK_MS = 15_000;
const FILE_ID = /^F[A-Z0-9]{2,20}$/;
const MIME = /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/i;

type SlackJson = Record<string, any>;
export type Net = (url: string, init?: RequestInit) => Promise<Response>;
const liveNet: Net = (url, init) => fetch(url, init);
let net: Net = liveNet;
export const __slackFileTest = { setNet(fn: Net | null) { net = fn ?? liveNet; } };

/** What the sync keeps of a Slack message's files: id, name, type, size. No URL, no thumbnail. */
export function filesOf(m: SlackJson): SlackInboxFile[] | undefined {
  const out = (Array.isArray(m.files) ? m.files : [])
    .filter((f: SlackJson) => f && typeof f.id === 'string' && FILE_ID.test(f.id) && f.mode !== 'tombstone' && f.mode !== 'hidden_by_limit')
    .map((f: SlackJson): SlackInboxFile => ({
      id: f.id,
      name: String(f.name || f.title || 'file').slice(0, 200),
      mimetype: typeof f.mimetype === 'string' && MIME.test(f.mimetype) ? f.mimetype.toLowerCase() : 'application/octet-stream',
      size: Number.isFinite(Number(f.size)) && Number(f.size) >= 0 ? Number(f.size) : 0,
    }));
  return out.length ? out : undefined;
}

/** image/* without svg (scriptable, and this is served on the app's own origin) */
export const isImage = (type: string | null | undefined) => {
  const t = (type ?? '').split(';')[0]!.trim().toLowerCase();
  return /^image\/[a-z0-9.+-]+$/.test(t) && !t.startsWith('image/svg') ? t : null;
};

/** The image types an upload may carry, checked against the bytes themselves */
export function sniffImage(b: Uint8Array): string | null {
  const at = (i: number, ...v: number[]) => v.every((x, k) => b[i + k] === x);
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png';
  if (at(0, 0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (at(0, 0x47, 0x49, 0x46, 0x38)) return 'image/gif';
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return 'image/webp';
  return null;
}

/** Only Slack's file host ever sees the token or the bytes */
export const onSlackFiles = (url: unknown) => {
  try { const u = new URL(String(url)); return u.protocol === 'https:' && u.hostname === 'files.slack.com' && !u.username && !u.password; } catch { return false; }
};

/** The whole stream, or null once it passes max bytes */
export async function readCapped(stream: ReadableStream<Uint8Array> | null, max: number): Promise<Uint8Array | null> {
  if (!stream) return new Uint8Array();
  const reader = stream.getReader();
  const parts: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.length;
    if (n > max) { await reader.cancel().catch(() => {}); return null; }
    parts.push(value);
  }
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

async function fileInfo(id: string): Promise<SlackJson | null> {
  for (const token of [config.slackUserToken, config.slackBotToken].filter(Boolean)) {
    const r = await net(`${config.slackApiBase}/files.info`, {
      method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ file: id }).toString(), signal: AbortSignal.timeout(SLACK_MS),
    }).catch(() => null);
    const j = await r?.json().catch(() => null) as SlackJson | null;
    if (j?.ok && j.file) return { ...j.file, token };
  }
  return null;
}

export const slackFile = new Hono();
slackFile.use('*', async (c, next) => {
  if (c.req.header('x-forwarded-host') !== undefined) return c.json({ error: SLACK_FILE_LOCAL }, 403);
  // an <img> on the app's own page; anything else (another site, a typed URL) is refused
  if (c.req.header('sec-fetch-site') !== 'same-origin') return c.json({ error: 'Same-origin requests only' }, 403);
  await next();
});

slackFile.get('/:itemId/:fileId', async c => {
  const { itemId, fileId } = c.req.param();
  const gone = () => c.json({ error: 'File not found on this item' }, 404);
  if (!/^[a-f0-9]{32}$/.test(itemId) || !FILE_ID.test(fileId)) return gone();
  const item = await findInboxItem(itemId);
  if (!item || item.mergedInto) return gone();
  const convs = item.sources.flatMap(s => (s.kind === 'slack' ? [s.conversationId] : []));
  const threads = await SlackThreads.find({ _id: { $in: convs } }, { projection: { messages: 1 } }).toArray();
  const stored = itemMessages(item, new Map(threads.map(t => [t._id, t.messages]))).flatMap(m => m.files ?? []).find(f => f.id === fileId);
  if (!stored) return gone();
  const cap = config.deskSlackFileMaxBytes;
  if (!isImage(stored.mimetype)) return c.json({ error: 'Only images are shown here' }, 415);
  if (stored.size > cap) return c.json({ error: 'File is over the size cap' }, 413);
  if (!config.slackUserToken && !config.slackBotToken) return c.json({ error: 'No Slack token is set' }, 503);

  const info = await fileInfo(fileId);
  if (!info) return c.json({ error: 'Slack did not return the file' }, 502);
  if (!isImage(info.mimetype)) return c.json({ error: 'Only images are shown here' }, 415);
  if (Number(info.size) > cap) return c.json({ error: 'File is over the size cap' }, 413);
  const url = info.url_private_download || info.url_private;
  if (!onSlackFiles(url)) return c.json({ error: 'Slack returned an unexpected file location' }, 502);
  const r = await net(String(url), { headers: { authorization: `Bearer ${info.token}` }, redirect: 'manual', signal: AbortSignal.timeout(SLACK_MS) }).catch(() => null);
  if (!r || r.status !== 200) { await r?.body?.cancel().catch(() => {}); return c.json({ error: 'Slack did not return the file' }, 502); }
  const type = isImage(r.headers.get('content-type'));
  if (!type) { await r.body?.cancel().catch(() => {}); return c.json({ error: 'Only images are shown here' }, 415); }
  if (Number(r.headers.get('content-length') ?? 0) > cap) { await r.body?.cancel().catch(() => {}); return c.json({ error: 'File is over the size cap' }, 413); }
  const bytes = await readCapped(r.body, cap);
  if (!bytes) return c.json({ error: 'File is over the size cap' }, 413);
  return new Response(bytes, { headers: {
    'content-type': type, 'content-length': String(bytes.length), 'cache-control': 'private, max-age=86400',
    'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox", 'content-disposition': 'inline',
  } });
});
