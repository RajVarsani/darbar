import type { Database } from 'bun:sqlite';
import { pollGithubReviews, type GithubReviewReader, type GithubReviewSubscription } from './github-review-events';
import { subscriptionDeliveryKey, type SubscriptionEvent } from './subscription-events';

interface Route { projectId: string; threadId: string }
interface Activation {
  workItemId: string;
  url: string;
}
interface Row extends Activation, Route {
  id: string;
  sourceKey: string;
  url: string;
  cursor: string | null;
}

export interface GithubSubscriptionConfig {
  ownerId: string;
  reader: GithubReviewReader;
  // Trusted private work-item ownership and current opted-in project thread.
  route(ownerId: string, workItemId: string): Route | null;
  send(threadId: string, event: SubscriptionEvent, deliveryKey: string): Promise<void>;
  enabled?: boolean;
}

function ensurePrLinks(db: Database) {
  db.exec(`CREATE TABLE IF NOT EXISTS github_pr_links (
    owner TEXT, account TEXT, item TEXT, url TEXT, linkedAt INTEGER NOT NULL,
    PRIMARY KEY(owner,account,item,url))`);
}

export function writeReviewLink(db: Database, owner: string, account: string, item: string, url: string, subscribe: boolean) {
  ensurePrLinks(db);
  db.transaction(() => {
    if (subscribe) {
      db.run('INSERT OR IGNORE INTO github_pr_links VALUES (?,?,?,?,?)',[owner,account,item,url,Math.floor(Date.now()/1000)*1000]);
      return;
    }
    db.run('DELETE FROM github_pr_links WHERE owner=? AND account=? AND item=? AND url=?',[owner,account,item,url]);
    if (!db.query("SELECT 1 FROM sqlite_master WHERE name='github_subscriptions'").get()) return;
    const params = [owner,account,item,url];
    const where = 'owner=? AND account=? AND workItemId=? AND notificationId=?';
    db.run(`DELETE FROM github_review_outbox WHERE activation IN (SELECT id FROM github_subscriptions WHERE ${where})`,params);
    db.run(`DELETE FROM github_subscriptions WHERE ${where}`,params);
  }).immediate();
}

export function githubSubscriptions(db: Database, config: GithubSubscriptionConfig) {
  const { ownerId, reader } = config;
  const accountId = reader.accountId;
  db.exec(`
    CREATE TABLE IF NOT EXISTS github_subscriptions (
      id TEXT PRIMARY KEY, owner TEXT NOT NULL, account TEXT NOT NULL, workItemId TEXT NOT NULL,
      notificationId TEXT NOT NULL, projectId TEXT NOT NULL, threadId TEXT NOT NULL,
      sourceKey TEXT NOT NULL, url TEXT NOT NULL, cursor TEXT,
      UNIQUE(owner, account, workItemId, notificationId)
    );
    CREATE TABLE IF NOT EXISTS github_review_outbox (
      deliveryKey TEXT PRIMARY KEY, activation TEXT NOT NULL, event TEXT NOT NULL,
      lease TEXT, retryAt INTEGER NOT NULL DEFAULT 0, sent INTEGER NOT NULL DEFAULT 0
    );
  `);
  ensurePrLinks(db);
  const rows = db.query<Row, [string, string]>('SELECT * FROM github_subscriptions WHERE owner=? AND account=?');
  const current = db.query<Row, [string,string,string]>('SELECT * FROM github_subscriptions WHERE owner=? AND account=? AND id=?');
  function resolve(input: Activation) {
    const route = config.route(ownerId, input.workItemId);
    const link = db.query<{linkedAt:number},[string,string,string,string]>(
      'SELECT linkedAt FROM github_pr_links WHERE owner=? AND account=? AND item=? AND url=?'
    ).get(ownerId,accountId,input.workItemId,input.url);
    return link && route ? {...route,...link,sourceKey:input.url,url:input.url} : null;
  }
  function authorized(row: Row) {
    const route = resolve(row);
    return route && route.projectId === row.projectId && route.threadId === row.threadId &&
      route.sourceKey === row.sourceKey && route.url === row.url && current.get(ownerId, accountId, row.id);
  }
  function activate(input: Activation, route = resolve(input)) {
    if (!route) throw new Error('No authorized linked pull request or project thread');
    db.run(`INSERT INTO github_subscriptions
      (id,owner,account,workItemId,notificationId,projectId,threadId,sourceKey,url)
      VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(owner,account,workItemId,notificationId) DO NOTHING`,
      [crypto.randomUUID(), ownerId, accountId, input.workItemId,input.url, route.projectId,route.threadId,route.sourceKey,route.url]);
  }
  async function sweep() {
    if (config.enabled !== true) return;
    for (const row of rows.all(ownerId, accountId)) {
      const linked = resolve(row);
      if (!linked || !authorized(row)) continue;
      const sub: GithubReviewSubscription = { linkedAt: linked.linkedAt, id: row.id, accountId,
        destination: { ownerId, projectId: row.projectId, workItemId: row.workItemId },
        source: { key: row.sourceKey, url: row.url } };
      const result = await pollGithubReviews(reader, sub, row.cursor && JSON.parse(row.cursor));
      if (result.kind !== 'error') db.transaction(() => {
        if (!authorized(row) || !db.run('UPDATE github_subscriptions SET cursor=? WHERE id=? AND cursor IS ?',
          [JSON.stringify(result.cursor),row.id,row.cursor]).changes) return;
        for (const event of result.events) {
          if (event.provider !== 'github' || event.sourceKey !== row.sourceKey) throw new Error('Event scope mismatch');
          db.run('INSERT INTO github_review_outbox(deliveryKey,activation,event) VALUES (?,?,?) ON CONFLICT(deliveryKey) DO NOTHING',
            [subscriptionDeliveryKey(sub.destination,event),row.id,JSON.stringify(event)]);
        }
      }).immediate();
      const pending = db.query<{ deliveryKey:string; event:string },[string,number]>(
        'SELECT deliveryKey,event FROM github_review_outbox WHERE activation=? AND sent=0 AND retryAt<=? ORDER BY rowid');
      for (const entry of pending.all(row.id,Date.now())) {
        const lease = crypto.randomUUID();
        if (!authorized(row) || !db.run('UPDATE github_review_outbox SET lease=?,retryAt=? WHERE deliveryKey=? AND sent=0 AND retryAt<=?',
          [lease,Date.now()+60_000,entry.deliveryKey,Date.now()]).changes) continue;
        const event: SubscriptionEvent = JSON.parse(entry.event);
        if (event.provider !== 'github' || event.sourceKey !== row.sourceKey ||
            entry.deliveryKey !== subscriptionDeliveryKey(sub.destination,event)) throw new Error('Outbox scope mismatch');
        try { await config.send(row.threadId,event,entry.deliveryKey); }
        catch { continue; }
        db.run('UPDATE github_review_outbox SET sent=1 WHERE deliveryKey=? AND lease=?',[entry.deliveryKey,lease]);
      }
    }
  }
  return { activate: db.transaction(activate).immediate, sweep,
    activateLinked: db.transaction((input: Activation) => {
      const route = resolve(input);
      if (!route) return;
      db.run('UPDATE github_subscriptions SET threadId=? WHERE owner=? AND account=? AND workItemId=? AND notificationId=? AND projectId=?',[route.threadId,ownerId,accountId,input.workItemId,input.url,route.projectId]);
      db.run(`DELETE FROM github_subscriptions WHERE owner=? AND account=? AND workItemId=? AND notificationId=?
        AND (projectId<>? OR threadId<>? OR sourceKey<>? OR url<>?)`,
        [ownerId, accountId, input.workItemId, input.url, route.projectId, route.threadId, route.sourceKey, route.url]);
      activate(input, route);
    }).immediate,
  };
}

export function startGithubSubscriptionScheduler(db: Database, config: GithubSubscriptionConfig, intervalMs: number,
  onError: (error: unknown) => void) {
  if (config.enabled !== true) return () => {};
  const worker = githubSubscriptions(db, config);
  let stopped = false;
  let timer: ReturnType<typeof setTimeout>;
  async function tick() {
    try { await worker.sweep(); }
    catch (error) { onError(error); }
    finally { if (!stopped) timer = setTimeout(tick, intervalMs); }
  }
  void tick();
  return () => { stopped = true; clearTimeout(timer); };
}
