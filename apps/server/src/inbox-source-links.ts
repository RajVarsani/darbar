import type { Database } from 'bun:sqlite';

export type InboxSource =
  | { provider: 'slack'; workspaceId: string; channelId: string; askTs: string }
  | { provider: 'github'; accountId: string; threadId: string }
  | { provider: 'darbar'; instanceId: string; kind: 'task' | 'feedback'; recordId: string }
  | { provider: 'linear'; workspaceId: string; issueId: string };

export type InboxSourceRelation = 'same_obligation' | 'related';

function identityPart(value: string, pattern: RegExp) {
  if (typeof value !== 'string' || !pattern.test(value)) throw new Error('Invalid inbox source identity');
  return value;
}

const githubId = /^[1-9]\d*$/;
const slackId = /^[A-Z0-9]+$/;
const objectId = /^[0-9a-f]{24}$/i;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function githubInboxAccountKey(accountId: string): string {
  return `github:github.com:user:${identityPart(accountId, githubId)}`;
}

export function inboxSourceKey(source: InboxSource): string {
  switch (source.provider) {
    case 'slack':
      return JSON.stringify([
        'slack', identityPart(source.workspaceId, slackId), identityPart(source.channelId, slackId),
        identityPart(source.askTs, /^[1-9][0-9]*\.[0-9]{6}$/),
      ]);
    case 'github':
      return `${githubInboxAccountKey(source.accountId)}:notification:${identityPart(source.threadId, githubId)}`;
    case 'darbar':
      return JSON.stringify([
        'darbar', identityPart(source.instanceId, /^[a-z0-9_.-]+$/i), source.kind,
        identityPart(source.recordId, objectId).toLowerCase(),
      ]);
    case 'linear':
      return JSON.stringify([
        'linear', identityPart(source.workspaceId, uuid).toLowerCase(), identityPart(source.issueId, uuid).toLowerCase(),
      ]);
  }
}

/** Bind to the authenticated private inbox owner and a server-owned database. */
export function createInboxSourceLinks(db: Database, ownerId: string) {
  if (!ownerId.trim()) throw new Error('Private inbox owner ID is required');
  db.exec(`
    CREATE TABLE IF NOT EXISTS inbox_source_links (
      owner_id TEXT NOT NULL,
      work_item_id TEXT NOT NULL,
      source_key TEXT NOT NULL,
      relation TEXT NOT NULL CHECK (relation IN ('same_obligation', 'related')),
      PRIMARY KEY (owner_id, work_item_id, source_key)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS inbox_source_single_obligation
      ON inbox_source_links (owner_id, source_key) WHERE relation = 'same_obligation';
    CREATE INDEX IF NOT EXISTS inbox_source_links_by_source
      ON inbox_source_links (owner_id, source_key, work_item_id);
  `);

  const upsert = db.query(`
    INSERT INTO inbox_source_links (owner_id, work_item_id, source_key, relation)
    VALUES (?, ?, ?, ?)
    ON CONFLICT (owner_id, work_item_id, source_key) DO UPDATE SET relation = excluded.relation
  `);
  const remove = db.query('DELETE FROM inbox_source_links WHERE owner_id = ? AND work_item_id = ? AND source_key = ?');
  const list = db.query<{ sourceKey: string; relation: InboxSourceRelation }, [string, string]>(`
    SELECT source_key AS sourceKey, relation FROM inbox_source_links
    WHERE owner_id = ? AND work_item_id = ? ORDER BY source_key
  `);
  const forSource = db.query<{ workItemId: string; relation: InboxSourceRelation }, [string, string]>(`
    SELECT work_item_id AS workItemId, relation FROM inbox_source_links
    WHERE owner_id = ? AND source_key = ? ORDER BY work_item_id
  `);

  return {
    link(workItemId: string, source: InboxSource, relation: InboxSourceRelation) {
      if (!workItemId.trim()) throw new Error('Work item ID is required');
      upsert.run(ownerId, workItemId, inboxSourceKey(source), relation);
    },
    unlink(workItemId: string, source: InboxSource): boolean {
      return remove.run(ownerId, workItemId, inboxSourceKey(source)).changes > 0;
    },
    list(workItemId: string) {
      return list.all(ownerId, workItemId);
    },
    forSource(source: InboxSource) {
      return forSource.all(ownerId, inboxSourceKey(source));
    },
  };
}
