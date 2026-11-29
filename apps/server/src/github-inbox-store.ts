import type { Database } from 'bun:sqlite';
import type { GithubInboxNotification, GithubInboxPoll, GithubInboxState } from './github-inbox';
import { githubInboxAccountKey, inboxSourceKey } from './inbox-source-links';

interface PollRow {
  revision: number;
  state: string | null;
  observedAt: number | null;
  retryAt: number | null;
}

interface GithubInboxCheckpoint {
  revision: number;
  state: GithubInboxState | null;
  observedAt: number | null;
  retryAt: number | null;
}

type SaveResult = 'saved' | 'stale' | 'deferred';

/** Pass the server's private inbox database and a pinned numeric GitHub account ID. */
export function createGithubInboxStore(db: Database, accountId: string) {
  const accountKey = githubInboxAccountKey(accountId);
  db.exec(`
    CREATE TABLE IF NOT EXISTS github_inbox_polls (
      account_key TEXT PRIMARY KEY NOT NULL,
      revision INTEGER NOT NULL,
      state TEXT,
      observed_at INTEGER,
      retry_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS github_inbox_sources (
      account_key TEXT NOT NULL,
      source_key TEXT NOT NULL,
      notification TEXT NOT NULL,
      active INTEGER NOT NULL CHECK (active IN (0, 1)),
      PRIMARY KEY (account_key, source_key)
    );
    CREATE INDEX IF NOT EXISTS github_inbox_active_sources
      ON github_inbox_sources (account_key, source_key) WHERE active = 1;
  `);

  const readPoll = db.query<PollRow, [string]>(`
    SELECT revision, state, observed_at AS observedAt, retry_at AS retryAt
    FROM github_inbox_polls WHERE account_key = ?
  `);
  const writePoll = db.query(`
    INSERT INTO github_inbox_polls (account_key, revision, state, observed_at, retry_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT (account_key) DO UPDATE SET revision = excluded.revision, state = excluded.state,
      observed_at = excluded.observed_at, retry_at = excluded.retry_at
  `);
  const clearActive = db.query('UPDATE github_inbox_sources SET active = 0 WHERE account_key = ? AND active = 1');
  const upsertSource = db.query(`
    INSERT INTO github_inbox_sources (account_key, source_key, notification, active) VALUES (?, ?, ?, 1)
    ON CONFLICT (account_key, source_key) DO UPDATE SET notification = excluded.notification, active = 1
  `);
  const activeSources = db.query<{ notification: string }, [string]>(`
    SELECT notification FROM github_inbox_sources WHERE account_key = ? AND active = 1 ORDER BY source_key
  `);
  const findSource = db.query<{ notification: string; active: number }, [string, string]>(`
    SELECT notification, active FROM github_inbox_sources WHERE account_key = ? AND source_key = ?
  `);

  function checkpoint(): GithubInboxCheckpoint {
    const row = readPoll.get(accountKey);
    return {
      revision: row?.revision ?? 0,
      state: row?.state ? JSON.parse(row.state) as GithubInboxState : null,
      observedAt: row?.observedAt ?? null,
      retryAt: row?.retryAt ?? null,
    };
  }

  const read = db.transaction(() => ({
    ...checkpoint(),
    notifications: activeSources.all(accountKey).map(row => JSON.parse(row.notification) as GithubInboxNotification),
  }));

  const save = db.transaction((expectedRevision: number, result: GithubInboxPoll): SaveResult => {
    const previous = checkpoint();
    if (previous.revision !== expectedRevision) return 'stale';
    if (result.kind === 'deferred') return 'deferred';

    const accountMatches = (account: GithubInboxState['account']) =>
      account.host === 'github.com' && account.id === accountId;
    if (result.state && !accountMatches(result.state.account)) throw new Error('GitHub inbox account mismatch');

    let state = result.state;
    let observedAt = previous.observedAt;
    let retryAt = previous.retryAt;
    if (result.kind === 'snapshot') {
      if (!accountMatches(result.snapshot.account)) throw new Error('GitHub inbox account mismatch');
      const seen = new Set<string>();
      clearActive.run(accountKey);
      for (const notification of result.snapshot.notifications) {
        const key = inboxSourceKey({ provider: 'github', accountId, threadId: notification.threadId });
        if (notification.id !== key || seen.has(key)) throw new Error('Invalid GitHub inbox notification identity');
        seen.add(key);
        upsertSource.run(accountKey, key, JSON.stringify(notification));
      }
      observedAt = result.snapshot.observedAt;
      retryAt = null;
    } else if (result.kind === 'error') {
      retryAt = result.retryAt;
      // A failed scan can schedule a full retry, but cannot install a new validator.
      const baseline = previous.state ?? result.state;
      state = baseline && {
        ...baseline,
        lastModified: previous.state?.lastModified ?? null,
        refreshAt: 0,
        nextPollAt: retryAt,
        pollIntervalSeconds: result.state?.pollIntervalSeconds ?? baseline.pollIntervalSeconds,
      };
    } else {
      if (!previous.state || observedAt === null) throw new Error('GitHub inbox has no snapshot to retain');
      state = { ...result.state, lastModified: previous.state.lastModified, refreshAt: previous.state.refreshAt };
      retryAt = null;
    }
    writePoll.run(accountKey, expectedRevision + 1, state && JSON.stringify(state), observedAt, retryAt);
    return 'saved';
  });

  return {
    checkpoint,
    read,
    source(sourceKey: string) {
      const row = findSource.get(accountKey, sourceKey);
      return row && { notification: JSON.parse(row.notification) as GithubInboxNotification, active: row.active === 1 };
    },
    save(expectedRevision: number, result: GithubInboxPoll): SaveResult {
      return save.immediate(expectedRevision, result);
    },
  };
}
