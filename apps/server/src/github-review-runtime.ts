import { Database } from 'bun:sqlite';
import { Projects, Tasks, config } from '@darbar/core';
import { githubSubscriptions, type GithubSubscriptionConfig } from './github-subscriptions';
import { githubReviewSource } from './item-source-events';
import { triageItemSource } from './inbox-item-triage';
import { sendGithubReview } from './t3';

type Route = { projectId: string; threadId: string };

export async function projectRoute(workItemId: string, tasks = Tasks, projects = Projects): Promise<Route | null> {
  const task = await tasks.findOne({ shortId: workItemId }, { projection: { projectId: 1 } });
  if (!task) return null;
  const project = await projects.findOne({
    _id: task.projectId, archivedAt: null, 't3.enabled': true,
  }, { projection: { t3ThreadId: 1 } });
  return project?.t3ThreadId ? { projectId: project._id.toString(), threadId: project.t3ThreadId } : null;
}

export async function sweepLinkedReviews(db: Database, options: Omit<GithubSubscriptionConfig, 'route'>,
  resolve: (item: string) => Promise<Route | null>) {
  if (!options.enabled) return;
  const routes = new Map<string, Route>();
  const worker = githubSubscriptions(db, { ...options, route: (_, item) => routes.get(item) ?? null,
    async send(thread, event, key) {
      const [, project, item] = JSON.parse(key);
      const route = await resolve(item);
      if (route?.projectId !== project || route?.threadId !== thread) throw new Error('Project route changed');
      await options.send(thread, event, key);
    } });
  for (const link of db.query<{item:string;url:string},[string,string]>(
    'SELECT item,url FROM github_pr_links WHERE owner=? AND account=?'
  ).all(options.ownerId,options.reader.accountId)) {
    const route = await resolve(link.item);
    if (!route) continue;
    routes.set(link.item,route);
    worker.activateLinked({workItemId:link.item,url:link.url});
  }
  await worker.sweep();
}

export function rateLimitedReader(request: (path:string)=>Promise<Response>, interval:number) {
  let resumeAt = 0;
  const get = async (path: string) => {
    if (Date.now() < resumeAt) throw new Error('GitHub account rate limited');
    const response = await request(path);
    const retry = response.headers.get('retry-after');
    if (response.status === 429 || (response.status === 403 && (retry || response.headers.get('x-ratelimit-remaining') === '0'))) {
      const delay = retry && !Number.isFinite(Number(retry)) ? Date.parse(retry) : Date.now()+Number(retry)*1000;
      resumeAt = Math.max(Date.now()+interval, delay || 0, Number(response.headers.get('x-ratelimit-reset'))*1000 || 0);
    }
    return response;
  };
  return {get,nextDelay:() => Math.min(2147483647, Math.max(interval,resumeAt-Date.now()))};
}

export function routeGithubReview(deliver: GithubSubscriptionConfig['send']): GithubSubscriptionConfig['send'] {
  return async (thread, event, key) => {
    const [, , taskRef] = JSON.parse(key) as string[];
    if (!taskRef) throw new Error('Missing subscription task');
    await triageItemSource(githubReviewSource(event), event.occurredAt, { project: taskRef.replace(/-\d+$/, ''), taskRef });
    await deliver(thread, event, key);
  };
}

export function startGithubReviews() {
  if (!config.githubReviewsEnabled || !config.t3Enabled) return () => {};
  const { githubReviewAccount: accountId, githubReviewToken: token, githubReviewOwner: ownerId } = config;
  if (!token || !ownerId || !config.githubReviewDb || !/^[1-9]\d*$/.test(accountId) ||
      !Number.isSafeInteger(config.githubReviewPollMs) || config.githubReviewPollMs <= 0)
    throw new Error('Invalid GitHub review subscription configuration');
  const db = new Database(config.githubReviewDb, { create: true });
  const controller = new AbortController();
  const {get, nextDelay} = rateLimitedReader(path => fetch(new URL(path, 'https://api.github.com'), {
    headers: { Authorization: 'Bearer ' + token }, redirect: 'error', signal: controller.signal,
  }),config.githubReviewPollMs);
  let timer: ReturnType<typeof setTimeout>;
  let running = false;
  async function tick() {
    running = true;
    try {
      const user = await get('/user');
      const identity = user.ok ? await user.json() : null;
      if (!identity || typeof identity !== 'object' || !('id' in identity) || String(identity.id) !== accountId) throw new Error('GitHub review account mismatch');
      await sweepLinkedReviews(db, { enabled: true, ownerId, reader: { accountId, get }, send: routeGithubReview(sendGithubReview) }, projectRoute);
    } catch (error) { if (!controller.signal.aborted) console.error('GitHub review sweep failed', error); }
    finally {
      running = false;
      if (controller.signal.aborted) db.close();
      else timer = setTimeout(tick, nextDelay());
    }
  }
  void tick();
  return () => { controller.abort(); clearTimeout(timer); if (!running) db.close(); };
}
