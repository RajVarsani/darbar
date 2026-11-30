// DAR-483: agent asks, the now-line and waiting-on, through the real routes.
import { afterAll, beforeEach, expect, test } from 'bun:test';
import { config } from '@darbar/core';
import { api, project, req, reset, task, teardown } from './test-harness';
import { ANSWER_RETRY_MAX, retryUndeliveredAnswers } from './asks';

afterAll(teardown);
beforeEach(reset);

type Ask = { deliveryAttempts?: number; text: string; options?: string[]; answeredAt: string | null; answer: string | null; deliveredAt: string | null };
type TaskDoc = { shortId: string; notes: string; ask?: Ask | null; now?: { text: string } | null };
type Feed = { asks: { kind: string; taskRef: string; text: string; options: string[]; needsYou: boolean }[]; items: Item[] };
type Item = { id: string; turn: string; needsYou: boolean; waitingOn: { who: string } | null };

const asHeaders = (headers: Record<string, string>) => ({ 'content-type': 'application/json', ...headers });
const answer = (ref: string, body: unknown, headers: Record<string, string> = { 'sec-fetch-site': 'same-origin' }) =>
  api.request(`/desk/asks/${ref}/answer`, { method: 'POST', headers: asHeaders(headers), body: JSON.stringify(body) });

test('an ask lands in the Desk feed, is answered once, and notes carry the attributed answer', async () => {
  const p = await project();
  const t = await task(p.prefix, { status: 'in_progress' });
  const asked = await req<TaskDoc & { replaced: boolean }>('POST', `/tasks/${t.shortId}/ask`, { text: 'Run aws sso login?', options: ['yes', 'no'] });
  expect(asked.status).toBe(200);
  expect(asked.body.replaced).toBe(false);

  let feed = (await req<Feed>('GET', '/desk/items')).body;
  expect(feed.asks).toHaveLength(1);
  expect(feed.asks[0]).toMatchObject({ kind: 'ask', taskRef: t.shortId, text: 'Run aws sso login?', options: ['yes', 'no'], needsYou: true });

  const res = await answer(t.shortId, { answer: 'yes, do it' });
  expect(res.status).toBe(200);
  const done = await res.json() as { delivered: boolean };
  expect(done.delivered).toBe(false); // the scratch project has no T3 thread; the answer is still stored
  const row = (await req<TaskDoc>('GET', `/tasks/${t.shortId}`)).body;
  expect(row.ask).toMatchObject({ answer: 'yes, do it', deliveredAt: null });
  expect(row.notes).toContain('[Raj answered the ask');
  expect(row.notes).not.toContain('yes, do it');

  feed = (await req<Feed>('GET', '/desk/items')).body;
  expect(feed.asks).toHaveLength(0);
  expect((await answer(t.shortId, { answer: 'something else' })).status).toBe(409);
  expect((await answer(t.shortId, { answer: 'yes, do it' })).status).toBe(200); // same answer: retry, not an error
});

test('only the same-origin Desk can answer, and forwarded requests are refused', async () => {
  const p = await project();
  const t = await task(p.prefix, { status: 'in_progress' });
  await req('POST', `/tasks/${t.shortId}/ask`, { text: 'Go?' });
  expect((await answer(t.shortId, { answer: 'go' }, {})).status).toBe(403);
  expect((await answer(t.shortId, { answer: 'go' }, { 'sec-fetch-site': 'same-origin', 'x-forwarded-host': 'x.example' })).status).toBe(403);
  const ask = await api.request(`/tasks/${t.shortId}/ask`, { method: 'POST', headers: asHeaders({ 'x-forwarded-host': 'x.example' }), body: JSON.stringify({ text: 'x' }) });
  expect(ask.status).toBe(403);
  expect((await req<TaskDoc>('GET', `/tasks/${t.shortId}`)).body.ask?.answeredAt).toBeNull();
});

test('ask bodies are type-checked and a repeat of the same question is a no-op', async () => {
  const p = await project();
  const t = await task(p.prefix, { status: 'in_progress' });
  for (const body of [{}, { text: '' }, { text: 5 }, { text: 'q', options: 'a' }, { text: 'q', options: [1] }, { text: 'q', options: ['a', 'b', 'c', 'd', 'e', 'f', 'g'] },
    { text: 'q', t3ThreadId: '--help' }, { text: 'q', t3ThreadId: { $ne: 1 } }]) {
    expect((await req('POST', `/tasks/${t.shortId}/ask`, body)).status).toBe(400);
  }
  const first = await req<TaskDoc>('POST', `/tasks/${t.shortId}/ask`, { text: 'one question' });
  const again = await req<TaskDoc & { replaced: boolean }>('POST', `/tasks/${t.shortId}/ask`, { text: 'one question' });
  expect(again.body.replaced).toBe(false);
  expect(again.body.ask).toEqual(first.body.ask);
  const changed = await req<{ replaced: boolean }>('POST', `/tasks/${t.shortId}/ask`, { text: 'a different question' });
  expect(changed.body.replaced).toBe(true);
  expect((await req('PATCH', `/tasks/${t.shortId}`, { ask: { text: 'smuggled' } })).status).toBe(400);
});

test('an ask on a closed task is refused and a closed task drops its ask from the feed', async () => {
  const p = await project();
  const t = await task(p.prefix, { status: 'in_progress' });
  await req('POST', `/tasks/${t.shortId}/ask`, { text: 'Still needed?' });
  await req('PATCH', `/tasks/${t.shortId}`, { status: 'cancelled' });
  expect((await req<Feed>('GET', '/desk/items')).body.asks).toHaveLength(0);
  expect((await req('POST', `/tasks/${t.shortId}/ask`, { text: 'again' })).status).toBe(409);
});

test('ask and now never reach a shared board', async () => {
  const p = await project();
  const t = await task(p.prefix, { status: 'in_progress' });
  await req('POST', `/tasks/${t.shortId}/ask`, { text: 'private question' });
  await req('PUT', `/tasks/${t.shortId}/now`, { text: 'private line' });
  const board = await req<{ tasks: Record<string, unknown>[] }>('GET', `/p/${(p as unknown as { capId: string }).capId}`);
  expect(board.body.tasks[0]).not.toHaveProperty('ask');
  expect(board.body.tasks[0]).not.toHaveProperty('now');
  expect(JSON.stringify(board.body)).not.toContain('private');
});

test('now is set, replaced and cleared, and overlong or mistyped text is refused', async () => {
  const p = await project();
  const t = await task(p.prefix, { status: 'in_progress' });
  const set = await req<TaskDoc>('PUT', `/tasks/${t.shortId}/now`, { text: '  Building the feed  ' });
  expect(set.body.now?.text).toBe('Building the feed');
  expect((await req<TaskDoc>('PUT', `/tasks/${t.shortId}/now`, { text: 'Testing' })).body.now?.text).toBe('Testing');
  for (const body of [{}, { text: 4 }, { text: 'x'.repeat(301) }]) expect((await req('PUT', `/tasks/${t.shortId}/now`, body)).status).toBe(400);
  const cleared = await req<TaskDoc>('PUT', `/tasks/${t.shortId}/now`, { text: null });
  expect(cleared.body.now).toBeUndefined();
});

test('waiting-on holds an item and the awaited person posting in the thread releases it for good', async () => {
  const channel = 'D0WAIT';
  const first = await req<{ id: string }>('POST', '/desk/gabbar', {
    channel, channelType: 'im', ts: '1796040001.000000', senderId: 'U0ASKER', senderName: 'Asker', text: 'Can you look?', summary: 'Look',
  });
  const id = first.body.id;
  const put = await req<Item>('PUT', `/desk/items/${id}/waiting-on`, { who: 'Ben', userId: 'U0BEN' });
  expect(put.status).toBe(200);
  expect(put.body).toMatchObject({ turn: 'them', needsYou: false, waitingOn: { who: 'Ben' } });

  await req('POST', '/desk/gabbar', { channel, channelType: 'im', ts: '1796040002.000000', threadTs: '1796040001.000000', senderId: 'U0OTHER', senderName: 'Other', text: 'me too' });
  expect((await req<Item>('GET', `/desk/items/${id}`)).body.turn).toBe('them');

  await req('POST', '/desk/gabbar', { channel, channelType: 'im', ts: '1796040003.000000', threadTs: '1796040001.000000', senderId: 'U0BEN', senderName: 'Ben', text: 'done' });
  const after = (await req<Item>('GET', `/desk/items/${id}`)).body;
  expect(after.waitingOn).toBeNull();
  expect(after.turn).toBe('you');

  expect((await req('PUT', `/desk/items/${id}/waiting-on`, { who: '' })).status).toBe(400);
  expect((await req('PUT', `/desk/items/${id}/waiting-on`, { who: 'Ben', userId: 'not-an-id' })).status).toBe(400);
  expect((await req('PUT', `/desk/items/${id}/waiting-on`, { who: { $ne: 1 } })).status).toBe(400);
  await req('PUT', `/desk/items/${id}/waiting-on`, { who: 'Ben' });
  const cleared = await req<Item>('DELETE', `/desk/items/${id}/waiting-on`);
  expect(cleared.body.waitingOn).toBeNull();
});

type Frame = Record<string, unknown>;
async function watch(capId: string) {
  const res = await api.request(`/p/${capId}/stream`);
  const reader = (res.body as ReadableStream<Uint8Array>).getReader();
  const frames: Frame[] = [];
  const dec = new TextDecoder();
  let buf = '';
  const pump = (async () => {
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const chunk = buf.slice(0, i);
          buf = buf.slice(i + 2);
          if (chunk.includes('event: ping')) continue;
          const data = chunk.split('\n').filter(l => l.startsWith('data:')).map(l => l.slice(5).trim()).join('');
          if (data) frames.push(JSON.parse(data) as Frame);
        }
      }
    } catch { /* cancelled */ }
  })();
  const settle = async () => { for (let i = 0; i < 20; i++) await new Promise(r => setTimeout(r, 5)); };
  await settle();
  return { frames, settle, close: async () => { await reader.cancel().catch(() => {}); await pump; } };
}

test('the answer text reaches neither the shared board payload, its SSE deltas, nor the event log', async () => {
  const p = await project();
  const t = await task(p.prefix, { status: 'in_progress' });
  const stream = await watch((p as unknown as { capId: string }).capId);
  try {
    await req('POST', `/tasks/${t.shortId}/ask`, { text: 'private-question' });
    expect((await answer(t.shortId, { answer: 'private-answer-text' })).status).toBe(200);
    await stream.settle();
    const board = await api.request(`/p/${(p as unknown as { capId: string }).capId}`, { headers: { 'x-forwarded-host': 'shared.example' } });
    const payload = await board.text();
    expect(payload).toContain('[Raj answered the ask');
    expect(payload).not.toContain('private-answer-text');
    expect(payload).not.toContain('private-question');
    expect(stream.frames.some(f => f.kind === 'delta')).toBe(true);
    const frames = JSON.stringify(stream.frames);
    expect(frames).not.toContain('private-answer-text');
    expect(frames).not.toContain('private-question');
    expect((await req<TaskDoc>('GET', `/tasks/${t.shortId}`)).body.ask?.answer).toBe('private-answer-text'); // still kept locally
  } finally {
    await stream.close();
  }
});

test('the retry sweep takes the newest undelivered answers first and gives up at the cap', async () => {
  const p = await project();
  const refs: string[] = [];
  for (let i = 0; i < 22; i++) {
    const t = await task(p.prefix, { status: 'in_progress' });
    await req('POST', `/tasks/${t.shortId}/ask`, { text: `q${i}` });
    await answer(t.shortId, { answer: `a${i}` }); // no T3 thread on the scratch project: stays undelivered, 1 attempt
    refs.push(t.shortId);
    await new Promise(r => setTimeout(r, 2));
  }
  const attempts = async () => Promise.all(refs.map(async r => (await req<TaskDoc>('GET', `/tasks/${r}`)).body.ask?.deliveryAttempts));
  expect((await attempts()).every(a => a === 1)).toBe(true);
  await retryUndeliveredAnswers();
  const once = await attempts();
  expect(once.slice(2).every(a => a === 2)).toBe(true); // the 20 newest were tried
  expect(once.slice(0, 2)).toEqual([1, 1]); // the 2 oldest were left for a later pass
  for (let i = 0; i < ANSWER_RETRY_MAX * 2 + 3; i++) await retryUndeliveredAnswers();
  expect((await attempts()).every(a => a === ANSWER_RETRY_MAX)).toBe(true); // nobody starved, nobody retried past the cap
});

test('an item Raj filed himself through Gabbar and routed to an orchestrator stays in Needs you', async () => {
  const p = await project();
  const saved = config.gabbarOwnerId;
  (config as { gabbarOwnerId: string }).gabbarOwnerId = 'U0OWNER';
  try {
    const intake = await req<{ id: string }>('POST', '/desk/gabbar', {
      channel: 'D0OWN', channelType: 'im', ts: '1796040101.000000', senderId: 'U0OWNER', senderName: 'Raj', text: 'File this for me', summary: 'File',
    });
    const id = intake.body.id;
    await req('PATCH', `/desk/items/${id}`, { project: p.prefix });
    const item = (await req<Item & { state: string }>('GET', `/desk/items/${id}`)).body;
    expect(item.state).toBe('needs_you');
    expect(item).toMatchObject({ turn: 'you', needsYou: true });
  } finally {
    (config as { gabbarOwnerId: string }).gabbarOwnerId = saved;
  }
});
