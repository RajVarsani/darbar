import { Database } from 'bun:sqlite';
import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { GithubInboxNotification, GithubInboxPoll } from './github-inbox';
import { createGithubInboxStore } from './github-inbox-store';
import { createInboxSourceLinks } from './inbox-source-links';

const start = Date.parse('2026-11-27T12:00:00Z');
const retryAt = start + 180_000;

function fixture(accountId: string, threadId: string, title = 'Synthetic review'): GithubInboxNotification {
  const subject = {
    key: 'github:github.com:repo:88:pull_request:17', kind: 'pull_request' as const, number: 17,
    url: 'https://github.com/example/widgets/pull/17',
  };
  return {
    id: `github:github.com:user:${accountId}:notification:${threadId}`, threadId, title,
    url: subject.url, repository: { id: '88', fullName: 'example/widgets', url: 'https://github.com/example/widgets' },
    subject, reason: 'review_requested', signal: 'review_request', unread: true,
    updatedAt: '2026-11-27T11:51:00.000Z', lastReadAt: null,
  };
}

function snapshot(accountId: string, notifications: GithubInboxNotification[], observedAt = start): Extract<GithubInboxPoll, { kind: 'snapshot' }> {
  const account = { host: 'github.com' as const, id: accountId, login: 'fixture-user' };
  return {
    kind: 'snapshot', snapshot: { account, observedAt, notifications },
    state: {
      account, lastModified: new Date(observedAt).toUTCString(), refreshAt: observedAt + 900_000,
      nextPollAt: observedAt + 60_000, pollIntervalSeconds: 60,
    },
  };
}

test('reopens the checkpoint and active membership together, retaining inactive evidence by notification ID', () => {
  const directory = mkdtempSync(join(tmpdir(), 'dar453-test-'));
  const path = join(directory, 'inbox.sqlite');
  let db = new Database(path);
  try {
    const store = createGithubInboxStore(db, '123');
    const first = fixture('123', '1');
    const second = fixture('123', '2');
    const initial = snapshot('123', [first, second]);
    expect(store.save(0, initial)).toBe('saved');
    const linked = { provider: 'github', accountId: '123', threadId: first.threadId } as const;
    createInboxSourceLinks(db, 'owner').link('review', linked, 'same_obligation');
    db.close();
    db = new Database(path);

    const reopened = createGithubInboxStore(db, '123');
    expect(reopened.read()).toEqual({
      revision: 1, state: initial.state, observedAt: start, retryAt: null, notifications: [first, second],
    });
    const changed = { ...second, title: 'Renamed synthetic review' };
    expect(reopened.save(1, snapshot('123', [changed], start + 60_000))).toBe('saved');
    expect(reopened.read().notifications).toEqual([changed]);
    expect(reopened.source(first.id)).toEqual({ notification: first, active: false });
    expect(reopened.source(second.id)).toEqual({ notification: changed, active: true });
    expect(createInboxSourceLinks(db, 'owner').forSource(linked)).toEqual([
      { workItemId: 'review', relation: 'same_obligation' },
    ]);

    expect(reopened.save(2, snapshot('123', [], start + 120_000))).toBe('saved');
    expect(reopened.read().notifications).toEqual([]);
    expect(reopened.source(second.id)?.active).toBe(false);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('preserves completed membership through 304, defer and failure, keeping a full retry checkpoint', () => {
  using db = new Database(':memory:');
  const store = createGithubInboxStore(db, '123');
  const row = fixture('123', '1');
  const initial = snapshot('123', [row]);
  store.save(0, initial);
  const later = { ...initial.state, nextPollAt: start + 120_000 };
  expect(store.save(1, { kind: 'unchanged', state: later })).toBe('saved');
  expect(store.save(2, { kind: 'deferred', state: later })).toBe('deferred');
  expect(store.save(2, {
    kind: 'error', error: { code: 'http', status: 429 },
    state: { ...later, lastModified: new Date(retryAt).toUTCString(), pollIntervalSeconds: 90 }, retryAt,
  })).toBe('saved');
  expect(store.read()).toEqual({
    revision: 3, observedAt: start, retryAt, notifications: [row],
    state: { ...later, refreshAt: 0, nextPollAt: retryAt, pollIntervalSeconds: 90 },
  });

  const next = snapshot('123', [fixture('123', '2')], retryAt);
  expect(store.save(3, next)).toBe('saved');
  expect(store.checkpoint()).toEqual({ revision: 4, state: next.state, observedAt: retryAt, retryAt: null });
});

test('retains a first-poll retry without leaking account data or accepting another account', () => {
  using db = new Database(':memory:');
  const store = createGithubInboxStore(db, '123');
  const other = createGithubInboxStore(db, '456');
  expect(store.save(0, { kind: 'error', error: { code: 'authentication' }, state: null, retryAt })).toBe('saved');
  expect(store.read()).toEqual({ revision: 1, state: null, observedAt: null, retryAt, notifications: [] });

  const row = fixture('456', '1');
  expect(other.save(0, snapshot('456', [row]))).toBe('saved');
  expect(store.source(row.id)).toBeNull();
  expect(() => store.save(1, snapshot('456', [row]))).toThrow('account mismatch');
  expect(() => store.save(1, snapshot('123', [row]))).toThrow('notification identity');
  expect(store.read()).toMatchObject({ revision: 1, state: null, retryAt, notifications: [] });
  expect(other.source(row.id)?.active).toBe(true);
});

test('rolls back a failed source write and rejects a competing stale poll result across connections', () => {
  const directory = mkdtempSync(join(tmpdir(), 'dar453-test-'));
  try {
    const path = join(directory, 'inbox.sqlite');
    using writer = new Database(path);
    using reader = new Database(path);
    const store = createGithubInboxStore(writer, '123');
    const competing = createGithubInboxStore(reader, '123');
    const initial = snapshot('123', [fixture('123', '1')]);
    store.save(0, initial);
    const before = competing.read();
    const broken = fixture('123', '3');
    writer.exec(`
      CREATE TRIGGER synthetic_write_failure BEFORE INSERT ON github_inbox_sources
      WHEN NEW.source_key = 'github:github.com:user:123:notification:3'
      BEGIN SELECT RAISE(ABORT, 'synthetic write failure'); END;
    `);
    const added = fixture('123', '2');
    expect(() => store.save(before.revision, snapshot('123', [added, broken]))).toThrow('synthetic write failure');
    expect(competing.read()).toEqual(before);
    expect(competing.source(added.id)).toBeNull();

    const winner = snapshot('123', [added], start + 60_000);
    expect(store.save(before.revision, winner)).toBe('saved');
    expect(competing.save(before.revision, { kind: 'error', error: { code: 'transport' }, state: initial.state, retryAt })).toBe('stale');
    expect(competing.read()).toEqual({
      revision: 2, state: winner.state, observedAt: winner.snapshot.observedAt, retryAt: null, notifications: [added],
    });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
