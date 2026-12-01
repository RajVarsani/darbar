import { afterAll, afterEach, beforeEach, expect, spyOn, test } from 'bun:test';
import { config, InboxItems, SlackThreads } from '@darbar/core';
import type { InboxItemDoc, InboxSlackSource, SlackThreadDoc } from '@darbar/core';
import { api, reset, teardown } from './test-harness';
import { __slackSendTest } from './slack-send';
import { __slackFileTest, filesOf } from './slack-files';

// DAR-546: Slack images on the Desk (read through a local route) and Raj's image replies (uploaded as him)
const OWNER = 'U0RAJ';
const CH = 'C0FILE0001', DM = 'D0FILE0001';
const root = '1796050000.000000';
const ts = (n: number) => `${1796050000 + n}.000000`;
const ITEM = 'd'.repeat(32), OTHER = 'e'.repeat(32);
const KEY = `slack:${CH}:${root}`;
const saved = { slackUserToken: config.slackUserToken, slackBotToken: config.slackBotToken, gabbarOwnerId: config.gabbarOwnerId, deskSlackSend: config.deskSlackSend,
  deskSlackFileMaxBytes: config.deskSlackFileMaxBytes, deskSlackUploadMaxFiles: config.deskSlackUploadMaxFiles };
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const b64 = (b: Uint8Array) => Buffer.from(b).toString('base64');

const slackSrc = (channel: string, conv: string, threadTs: string | null, tss: string[]): InboxSlackSource => ({
  kind: 'slack', id: 's' + conv.length + tss[0], conversationId: conv, channel, threadTs, fromTs: tss[0]!, toTs: tss.at(-1)!, messageTs: tss,
  permalink: 'https://x', label: '#files', participantIds: ['U0OTHER'],
});
const item = (id: string, sources: InboxItemDoc['sources']): InboxItemDoc => ({
  _id: id, title: 't', summary: 's', state: 'needs_you', why: '', project: null, taskRef: null, sources, lastActivityTs: ts(1), closedAt: null, closedBy: null,
});
const files = {
  F0IMG: { id: 'F0IMG0001', name: 'shot.png', mimetype: 'image/png', size: 12 },
  F0PDF: { id: 'F0PDF0001', name: 'spec.pdf', mimetype: 'application/pdf', size: 900 },
  F0SVG: { id: 'F0SVG0001', name: 'x.svg', mimetype: 'image/svg+xml', size: 40 },
  F0BIG: { id: 'F0BIG0001', name: 'big.png', mimetype: 'image/png', size: 50_000_000 },
};
const cache = (): SlackThreadDoc => ({
  _id: `${CH}:${root}`, channel: CH, channelKind: 'channel', channelName: '#files', threadTs: root, title: 't', participants: [{ id: 'U0OTHER', name: 'Ada' }],
  messages: [
    { ts: ts(1), user: 'U0OTHER', userName: 'Ada', text: 'look', via: null, files: [files.F0IMG, files.F0PDF, files.F0SVG, files.F0BIG] },
    { ts: ts(2), user: 'U0OTHER', userName: 'Ada', text: 'and this', via: null },
  ],
  messageCount: 2, lastTs: ts(2), lastInboundTs: ts(2), lastOutboundTs: null, reason: 'participant', closedAt: null, closedAtTs: null,
  project: null, projectSource: null, taskRef: null, feedbackRef: null, itemTriage: { through: ts(2) }, checkedAt: new Date(), createdAt: new Date(), updatedAt: new Date(),
});

// ---- stub network: Slack API and file hosts. Nothing leaves the process.
type Seen = { url: string; auth: string | null; body: string };
let seen: Seen[] = [];
let info: Record<string, Record<string, unknown>> = {};
let bodies: Record<string, { type: string; bytes: Uint8Array }> = {};
const stubNet = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
  const url = String(input instanceof Request ? input.url : input);
  const h = new Headers(init?.headers);
  const body = init?.body instanceof Uint8Array ? `<${init.body.length} bytes>` : String(init?.body ?? '');
  seen.push({ url, auth: h.get('authorization'), body });
  if (url.endsWith('/files.info')) {
    const id = new URLSearchParams(body).get('file') ?? '';
    return Response.json(info[id] ? { ok: true, file: info[id] } : { ok: false, error: 'file_not_found' });
  }
  if (url.endsWith('/files.getUploadURLExternal')) return Response.json({ ok: true, upload_url: 'https://files.slack.com/upload/v1/abc', file_id: 'F0NEW' + seen.length });
  if (url.startsWith('https://files.slack.com/upload/')) return new Response('OK - 12', { status: 200 });
  if (url.endsWith('/files.completeUploadExternal')) {
    const p = new URLSearchParams(body);
    return Response.json({ ok: true, files: JSON.parse(p.get('files') ?? '[]').map((f: { id: string }) => ({ id: f.id, shares: { public: { [p.get('channel_id')!]: [{ ts: ts(9) }] } } })) });
  }
  const file = bodies[url];
  if (file) return new Response(file.bytes, { headers: { 'content-type': file.type, 'content-length': String(file.bytes.length) } });
  return new Response('nope', { status: 404 });
};
const slackInfo = (f: { id: string; mimetype: string; size: number }, url = `https://files.slack.com/files-pri/T0-${f.id}/download/x`) => {
  info[f.id] = { id: f.id, mimetype: f.mimetype, size: f.size, url_private_download: url };
  return url;
};

const GOOD = { 'content-type': 'application/json', origin: `http://127.0.0.1:${config.port}`, 'sec-fetch-site': 'same-origin', 'x-darbar-intent': 'raj-send' };
const upload = (body: unknown, headers: Record<string, string | null> = {}) => {
  const h: Record<string, string> = {};
  for (const [k, v] of Object.entries({ ...GOOD, ...headers })) if (v !== null) h[k] = v;
  return api.request('/desk/slack/upload', { method: 'POST', headers: h, body: JSON.stringify(body) });
};
const up = (over: Record<string, unknown> = {}) => ({ itemId: ITEM, sourceKey: KEY, text: 'see attached', files: [{ name: 'paste.png', type: 'image/png', data: b64(PNG) }], ...over });
const getFile = (path: string, headers: Record<string, string> = { 'sec-fetch-site': 'same-origin' }) => api.request(path, { headers });

beforeEach(async () => {
  await reset();
  seen = []; info = {}; bodies = {};
  __slackFileTest.setNet(stubNet);
  __slackSendTest.setNet(stubNet);
  Object.assign(config, { slackUserToken: 'synthetic-user-token', slackBotToken: 'synthetic-bot-token', gabbarOwnerId: OWNER, deskSlackSend: true,
    deskSlackFileMaxBytes: 1_000_000, deskSlackUploadMaxFiles: 2 });
  await InboxItems.insertMany([
    item(ITEM, [slackSrc(CH, `${CH}:${root}`, root, [ts(1), ts(2)]), slackSrc(DM, `${DM}:dm`, null, [ts(5)])]),
    item(OTHER, [slackSrc('C0OTHER001', `C0OTHER001:${root}`, root, [ts(1)])]),
  ]);
  await SlackThreads.insertMany([cache()]);
});
afterEach(() => { __slackFileTest.setNet(null); __slackSendTest.setNet(null); __slackSendTest.setSlack(null); Object.assign(config, saved); });
afterAll(teardown);

test('the sync keeps file metadata only: id, name, type, size; never a url', () => {
  const got = filesOf({ files: [
    { id: 'F0A', name: 'a.png', mimetype: 'image/png', size: 10, url_private: 'https://files.slack.com/x', thumb_64: 'https://y' },
    { id: 'bad id', name: 'x' }, { id: 'F0T', mode: 'tombstone' }, { id: 'F0H', mode: 'hidden_by_limit' },
  ] });
  expect(got).toEqual([{ id: 'F0A', name: 'a.png', mimetype: 'image/png', size: 10 }]);
  expect(filesOf({})).toBeUndefined();
});

test('file route streams an image the item holds, through the user token, with no token in the reply', async () => {
  const url = slackInfo(files.F0IMG);
  bodies[url] = { type: 'image/png', bytes: PNG };
  const res = await getFile(`/desk/slack-file/${ITEM}/${files.F0IMG.id}`);
  expect(res.status).toBe(200);
  expect(res.headers.get('content-type')).toBe('image/png');
  expect(res.headers.get('x-content-type-options')).toBe('nosniff');
  expect(new Uint8Array(await res.arrayBuffer())).toEqual(PNG);
  expect(seen.map(s => [s.url.replace(config.slackApiBase, 'API'), s.auth])).toEqual([['API/files.info', 'Bearer synthetic-user-token'], [url, 'Bearer synthetic-user-token']]);
  expect(seen.every(s => !s.url.includes('synthetic'))).toBe(true);
  expect([...res.headers.values()].join(' ')).not.toContain('synthetic');
});

test('file route is local only: x-forwarded-host and cross-site loads are refused before Slack', async () => {
  slackInfo(files.F0IMG);
  for (const value of ['darbar.example.com', '', 'localhost']) {
    expect((await getFile(`/desk/slack-file/${ITEM}/${files.F0IMG.id}`, { 'sec-fetch-site': 'same-origin', 'x-forwarded-host': value })).status).toBe(403);
  }
  for (const site of ['cross-site', 'same-site']) expect((await getFile(`/desk/slack-file/${ITEM}/${files.F0IMG.id}`, { 'sec-fetch-site': site })).status).toBe(403);
  expect((await getFile(`/desk/slack-file/${ITEM}/${files.F0IMG.id}`, {})).status).toBe(403);
  expect((await getFile(`/inbox/slack-file/${ITEM}/${files.F0IMG.id}`)).status).toBe(404);
  expect(seen).toEqual([]);
});

test('file route serves only files of a message the item holds', async () => {
  slackInfo(files.F0IMG);
  expect((await getFile(`/desk/slack-file/${OTHER}/${files.F0IMG.id}`)).status).toBe(404);
  expect((await getFile(`/desk/slack-file/${ITEM}/F0NOTHERE1`)).status).toBe(404);
  expect((await getFile(`/desk/slack-file/${'c'.repeat(32)}/${files.F0IMG.id}`)).status).toBe(404);
  expect((await getFile(`/desk/slack-file/nothex/${files.F0IMG.id}`)).status).toBe(404);
  expect(seen).toEqual([]);
});

test('file route refuses non-images, svg, oversize files and a Slack reply that turns out not to be an image', async () => {
  for (const f of [files.F0PDF, files.F0SVG]) {
    slackInfo(f);
    expect([f.name, (await getFile(`/desk/slack-file/${ITEM}/${f.id}`)).status]).toEqual([f.name, 415]);
  }
  slackInfo(files.F0BIG);
  expect((await getFile(`/desk/slack-file/${ITEM}/${files.F0BIG.id}`)).status).toBe(413);
  expect(seen).toEqual([]);
  // stored as png, Slack serves html: refused, not passed through
  const url = slackInfo(files.F0IMG);
  bodies[url] = { type: 'text/html', bytes: new TextEncoder().encode('<script>x</script>') };
  expect((await getFile(`/desk/slack-file/${ITEM}/${files.F0IMG.id}`)).status).toBe(415);
  // a body larger than the cap is cut off, not streamed
  bodies[url] = { type: 'image/png', bytes: new Uint8Array(config.deskSlackFileMaxBytes + 1) };
  expect((await getFile(`/desk/slack-file/${ITEM}/${files.F0IMG.id}`)).status).toBe(413);
});

test('file route never sends a token off Slack', async () => {
  slackInfo(files.F0IMG, 'https://evil.example/files/x.png');
  bodies['https://evil.example/files/x.png'] = { type: 'image/png', bytes: PNG };
  expect((await getFile(`/desk/slack-file/${ITEM}/${files.F0IMG.id}`)).status).toBe(502);
  expect(seen.some(s => s.url.includes('evil.example'))).toBe(false);
});

test('upload posts into the stored thread as Raj, never where the body says, with one audit line and no content', async () => {
  const log = spyOn(console, 'log').mockImplementation(() => {});
  const res = await upload(up({ channel: 'C0EVIL0001', channel_id: 'C0EVIL0001', thread_ts: '1.000000', threadTs: '2.000000' }));
  const lines = log.mock.calls.map(c => String(c[0])).filter(l => l.startsWith('audit desk-slack'));
  log.mockRestore();
  expect(res.status).toBe(200);
  const calls = seen.map(s => s.url.replace(config.slackApiBase, 'API'));
  expect(calls).toEqual(['API/files.getUploadURLExternal', 'https://files.slack.com/upload/v1/abc', 'API/files.completeUploadExternal']);
  expect(seen[0]!.auth).toBe('Bearer synthetic-user-token');
  expect(seen[1]!.auth).toBeNull();
  const done = new URLSearchParams(seen[2]!.body);
  expect(done.get('channel_id')).toBe(CH);
  expect(done.get('thread_ts')).toBe(root);
  expect(done.get('initial_comment')).toBe('see attached');
  const body = await res.json() as { message: { ts: string; via: string; files: unknown[] } };
  expect(body.message).toMatchObject({ ts: ts(9), via: 'raj', files: [{ name: 'paste.png', mimetype: 'image/png', size: PNG.length }] });
  expect((await SlackThreads.findOne({ _id: `${CH}:${root}` }))).toMatchObject({ lastOutboundTs: ts(9) });
  expect(lines).toHaveLength(1);
  expect(lines[0]).toContain('"kind":"upload"');
  expect(lines[0]).toContain(`"channel":"${CH}"`);
  expect(lines[0]).not.toContain('see attached');
  expect(lines[0]).not.toContain('paste.png');
});

test('upload guards: tunnel, missing intent, wrong origin, cross-site and form posts are refused before Slack', async () => {
  const bad: [string, Record<string, string | null>][] = [
    ['tunnel', { 'x-forwarded-host': 'darbar.example.com' }],
    ['empty tunnel header', { 'x-forwarded-host': '' }],
    ['no intent', { 'x-darbar-intent': null }],
    ['wrong intent', { 'x-darbar-intent': 'raj-desk' }],
    ['form post', { 'content-type': 'multipart/form-data; boundary=x' }],
    ['other origin', { origin: 'https://evil.example' }],
    ['cross-site', { 'sec-fetch-site': 'cross-site' }],
  ];
  for (const [what, h] of bad) expect([what, (await upload(up(), h)).status]).toEqual([what, 403]);
  config.deskSlackSend = false;
  expect((await upload(up())).status).toBe(404);
  expect(seen).toEqual([]);
});

test('upload takes channel and thread only from a source the item holds', async () => {
  expect((await upload(up({ sourceKey: `slack:C0OTHER001:${root}` }))).status).toBe(404);
  expect((await upload(up({ itemId: OTHER }))).status).toBe(404);
  expect(seen).toEqual([]);
  // a DM source posts unthreaded into the DM
  expect((await upload(up({ sourceKey: `slack:${DM}:dm` }))).status).toBe(200);
  const done = new URLSearchParams(seen.at(-1)!.body);
  expect([done.get('channel_id'), done.get('thread_ts')]).toEqual([DM, null]);
});

test('upload is images only, capped per file and in count, and string-typed', async () => {
  const one = (f: Record<string, unknown>) => up({ files: [{ name: 'a.png', type: 'image/png', data: b64(PNG), ...f }] });
  const bad: [string, unknown][] = [
    ['pdf', one({ type: 'application/pdf' })],
    ['svg', one({ type: 'image/svg+xml' })],
    ['png label, html bytes', one({ data: b64(new TextEncoder().encode('<html><script>x</script>')) })],
    ['not base64', one({ data: '!!!' })],
    ['empty file', one({ data: '' })],
    ['numeric name', one({ name: 5 })],
    ['no files', up({ files: [] })],
    ['files not an array', up({ files: 'x' })],
    ['too many', up({ files: [0, 1, 2].map(i => ({ name: `${i}.png`, type: 'image/png', data: b64(PNG) })) })],
    ['broadcast', up({ alsoToChannel: true })],
    ['text too long', up({ text: 'x'.repeat(4001) })],
  ];
  for (const [what, body] of bad) expect([what, (await upload(body)).status]).toEqual([what, 400]);
  config.deskSlackFileMaxBytes = 8;
  expect((await upload(up())).status).toBe(413);
  config.deskSlackFileMaxBytes = 1_000_000;
  // a body beyond count x cap is cut off while it is read
  expect((await upload({ ...up(), pad: 'x'.repeat(3_000_000) })).status).toBe(413);
  expect(seen).toEqual([]);
  expect((await upload(up({ text: undefined }))).status).toBe(200);
});

test('upload: a Slack refusal or a non-Slack upload url stops it, and leaks no token', async () => {
  __slackSendTest.setNet(async (input, init) => {
    const url = String(input);
    seen.push({ url, auth: new Headers(init?.headers).get('authorization'), body: '' });
    if (url.endsWith('/files.getUploadURLExternal')) return Response.json({ ok: true, upload_url: 'https://evil.example/up', file_id: 'F0X' });
    return Response.json({ ok: false });
  });
  const res = await upload(up());
  expect(res.status).toBe(502);
  expect(seen.map(s => s.url)).not.toContain('https://evil.example/up');
  expect(JSON.stringify(await res.json())).not.toContain('synthetic');
  __slackSendTest.setNet(async () => Response.json({ ok: false, error: 'not_in_channel' }));
  const refused = await upload(up());
  expect(refused.status).toBe(502);
  expect((await refused.json() as { error: string }).error).toContain('not_in_channel');
  expect((await SlackThreads.findOne({ _id: `${CH}:${root}` }))!.messageCount).toBe(2);
});

test('upload: a valid PNG over 7 MB under the default cap reaches Slack (DAR-FB-234)', async () => {
  Object.assign(config, { deskSlackFileMaxBytes: 10_000_000 });
  const big = new Uint8Array(7_500_000); big.set(PNG);
  const res = await upload(up({ files: [{ name: 'big.png', type: 'image/png', data: b64(big) }] }));
  expect(res.status).toBe(200);
  expect(seen.some(s => s.url.endsWith('/files.completeUploadExternal'))).toBe(true);
});

test('upload: Mongo failing after Slack accepted the post still answers success with a warning and an audit note', async () => {
  const log = spyOn(console, 'log').mockImplementation(() => {});
  const err = spyOn(console, 'error').mockImplementation(() => {});
  const fail = spyOn(SlackThreads, 'findOne').mockRejectedValue(new Error('mongo down'));
  const res = await upload(up());
  fail.mockRestore(); err.mockRestore();
  const lines = log.mock.calls.map(c => String(c[0])).filter(l => l.startsWith('audit desk-slack'));
  log.mockRestore();
  expect(res.status).toBe(200);
  const body = await res.json() as { message: unknown; warning?: string };
  expect(body.message).toBeNull();
  expect(body.warning).toContain('Posted to Slack');
  expect(lines).toHaveLength(1);
  expect(lines[0]).toContain('"persist":"failed"');
});
