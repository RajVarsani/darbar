const host = 'github.com';
const apiOrigin = `https://api.${host}`;
const pageSize = 50;
const defaultPollInterval = 60;
const refreshIntervalMs = 15 * 60_000;
const requestTimeoutMs = 20_000;
const repositoryName = /^[a-z\d-]+\/[a-z\d_.-]+$/i;

export interface GithubInboxAccount {
  host: typeof host;
  id: string;
  login: string;
}

export interface GithubInboxSubject {
  key: string;
  kind: 'pull_request' | 'issue';
  number: number;
  url: string;
}

export interface GithubInboxNotification {
  id: string;
  threadId: string;
  title: string;
  url: string;
  repository: { id: string; fullName: string; url: string };
  subject: GithubInboxSubject | null;
  reason: string;
  signal: 'review_request' | 'assignment' | 'direct_mention' | 'informational';
  unread: boolean;
  updatedAt: string;
  lastReadAt: string | null;
}

export interface GithubInboxState {
  account: GithubInboxAccount;
  /** Persist beside the complete snapshot. Partial scans leave the validator intact. */
  lastModified: string | null;
  refreshAt: number;
  nextPollAt: number;
  pollIntervalSeconds: number;
}

export interface GithubInboxSnapshot {
  account: GithubInboxAccount;
  observedAt: number;
  notifications: GithubInboxNotification[];
}

type FailureCode = 'authentication' | 'account_changed' | 'transport' | 'interrupted' | 'http' | 'invalid_response';

interface GithubInboxFailure {
  code: FailureCode;
  status?: number;
}

export type GithubInboxPoll =
  | { kind: 'snapshot'; snapshot: GithubInboxSnapshot; state: GithubInboxState }
  | { kind: 'unchanged' | 'deferred'; state: GithubInboxState }
  | { kind: 'error'; error: GithubInboxFailure; state: GithubInboxState | null; retryAt: number };

export type GithubInboxObligation =
  | { kind: 'confirmed' | 'no_current_obligation' | 'team_membership_unknown' | 'unverifiable'; checkedAt: number }
  | { kind: 'error'; error: GithubInboxFailure; retryAt: number };

export type GithubInboxRequest = (path: string, headers: Headers, signal?: AbortSignal) => Promise<Response>;

interface GithubInboxOptions {
  ghCli: string;
  /** Pin the configured account to a GitHub numeric user ID when one is known. */
  expectedAccountId?: string;
  /** One credential-bound session per operation. Paths are relative to api.github.com. */
  connect?: (signal?: AbortSignal) => Promise<GithubInboxRequest>;
  now?: () => number;
}

class InboxError extends Error {
  constructor(readonly code: FailureCode, readonly status?: number) {
    super(status === undefined ? code : `${code} (${status})`);
  }
}

async function connectGh(ghCli: string, signal?: AbortSignal): Promise<GithubInboxRequest> {
  const { GH_TOKEN: _gh, GITHUB_TOKEN: _github, ...env } = process.env;
  const timeout = AbortSignal.timeout(requestTimeoutMs);
  const authSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const processHandle = Bun.spawn([ghCli, 'auth', 'token', '--hostname', host], {
    env: { ...env, GH_PROMPT_DISABLED: '1' },
    stdin: 'ignore', stdout: 'pipe', stderr: 'ignore', signal: authSignal,
  });
  const [output, exitCode] = await Promise.all([new Response(processHandle.stdout).text(), processHandle.exited]);
  const token = output.trim();
  if (exitCode !== 0 || !token || /\s/.test(token)) throw new InboxError('authentication');

  return (path, headers, callerSignal) => {
    const url = new URL(path, apiOrigin);
    if (url.origin !== apiOrigin) throw new InboxError('invalid_response');
    headers.set('Authorization', `Bearer ${token}`);
    headers.set('Accept', 'application/vnd.github+json');
    headers.set('X-GitHub-Api-Version', '2026-03-10');
    const timeout = AbortSignal.timeout(requestTimeoutMs);
    return fetch(url, { method: 'GET', headers, redirect: 'manual', signal: callerSignal ? AbortSignal.any([timeout, callerSignal]) : timeout });
  };
}

function record(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new InboxError('invalid_response');
  return value as Record<string, unknown>;
}

function numericId(value: unknown): string {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) throw new InboxError('invalid_response');
  return String(value);
}

function timestamp(value: unknown): string {
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) throw new InboxError('invalid_response');
  return new Date(value).toISOString();
}

function subjectOf(type: unknown, url: unknown, fullName: string, repoId: string): GithubInboxSubject | null {
  const kind = type === 'PullRequest' ? 'pull_request' : type === 'Issue' ? 'issue' : null;
  if (!kind || typeof url !== 'string') return null;
  const ref = /^https:\/\/api\.github\.com\/repos\/([^/]+\/[^/]+)\/(pulls|issues)\/([1-9]\d*)$/i.exec(url);
  const number = Number(ref?.[3]);
  if (ref?.[1]?.toLowerCase() !== fullName || ref?.[2] !== (kind === 'pull_request' ? 'pulls' : 'issues') || !Number.isSafeInteger(number)) return null;
  const webPath = kind === 'pull_request' ? 'pull' : 'issues';
  return { key: `github:${host}:repo:${repoId}:${kind}:${number}`, kind, number, url: `https://${host}/${fullName}/${webPath}/${number}` };
}

function normalize(value: unknown, account: GithubInboxAccount): GithubInboxNotification {
  const row = record(value);
  const repo = record(row.repository);
  const rawSubject = record(row.subject);
  const threadId = row.id;
  if (typeof threadId !== 'string' || !/^[1-9]\d*$/.test(threadId)
      || typeof repo.full_name !== 'string' || !repositoryName.test(repo.full_name)
      || repo.full_name.endsWith('/.') || repo.full_name.endsWith('/..')
      || typeof rawSubject.title !== 'string' || typeof row.reason !== 'string' || typeof row.unread !== 'boolean') {
    throw new InboxError('invalid_response');
  }

  const fullName = repo.full_name.toLowerCase();
  const repoId = numericId(repo.id);
  const repository = { id: repoId, fullName, url: `https://${host}/${fullName}` };
  const subject = subjectOf(rawSubject.type, rawSubject.url, fullName, repoId);
  // GitHub keeps the thread's reason across unrelated updates.
  let signal: GithubInboxNotification['signal'] = 'informational';
  if (row.reason === 'review_requested' && subject?.kind === 'pull_request') signal = 'review_request';
  if (row.reason === 'assign' && subject) signal = 'assignment';
  if (row.reason === 'mention' && subject) signal = 'direct_mention';

  return {
    id: `github:${host}:user:${account.id}:notification:${threadId}`,
    threadId, title: rawSubject.title, url: subject?.url ?? `https://${host}/notifications`, repository, subject,
    reason: row.reason, signal, unread: row.unread, updatedAt: timestamp(row.updated_at),
    lastReadAt: row.last_read_at === null ? null : timestamp(row.last_read_at),
  };
}

function nextPage(link: string | null, page: number): boolean {
  if (link === null) return false;
  let hasNext = false;
  for (const item of link.split(/,\s*(?=<)/)) {
    const match = /^\s*<([^>]+)>;\s*rel="([a-z]+)"\s*$/.exec(item);
    if (!match?.[1]) throw new InboxError('invalid_response');
    if (match[2] !== 'next') continue;
    const url = URL.parse(match[1]);
    if (hasNext || !url || url.origin !== apiOrigin || url.username || url.password || url.pathname !== '/notifications'
        || url.searchParams.getAll('page').length !== 1 || url.searchParams.get('page') !== String(page + 1)) {
      throw new InboxError('invalid_response');
    }
    hasNext = true;
  }
  return hasNext;
}

function seconds(value: string | null): number | null {
  if (!value || !/^\d+$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed * 1_000) ? parsed : null;
}

function retryTime(response: Response, now: number): number {
  const retry = response.headers.get('retry-after');
  const delay = seconds(retry);
  const retryAt = delay !== null ? now + delay * 1_000 : Date.parse(retry ?? '');
  const reset = response.headers.get('x-ratelimit-remaining') === '0' ? seconds(response.headers.get('x-ratelimit-reset')) : null;
  return Math.max(Number.isFinite(retryAt) ? retryAt : 0, (reset ?? 0) * 1_000);
}

function failure(error: unknown, signal?: AbortSignal): GithubInboxFailure {
  if (signal?.aborted) return { code: 'interrupted' };
  if (error instanceof InboxError) return error.status === undefined ? { code: error.code } : { code: error.code, status: error.status };
  return { code: 'transport' };
}

async function json(response: Response): Promise<unknown> {
  if (response.status !== 200) {
    await response.body?.cancel();
    throw new InboxError(response.status === 401 ? 'authentication' : 'http', response.status);
  }
  try {
    return await response.json();
  } catch (error) {
    if (error instanceof SyntaxError) throw new InboxError('invalid_response');
    throw error;
  }
}

function hasUser(users: unknown, id: string): boolean {
  if (!Array.isArray(users)) throw new InboxError('invalid_response');
  return users.some(user => numericId(record(user).id) === id);
}

export function createGithubInbox(options: GithubInboxOptions) {
  const now = options.now ?? Date.now;
  const connect = options.connect ?? ((signal?: AbortSignal) => connectGh(options.ghCli, signal));

  async function session(expectedAccountId: string | undefined, send: (response: Response) => void, signal?: AbortSignal) {
    signal?.throwIfAborted();
    const request = await connect(signal);
    async function get(path: string, headers = new Headers()) {
      signal?.throwIfAborted();
      const response = await request(path, headers, signal);
      send(response);
      return response;
    }
    const user = record(await json(await get('/user')));
    if (typeof user.login !== 'string' || !user.login) throw new InboxError('invalid_response');
    const account: GithubInboxAccount = { host, id: numericId(user.id), login: user.login };
    if ((expectedAccountId && account.id !== expectedAccountId)
        || (options.expectedAccountId && account.id !== options.expectedAccountId)) throw new InboxError('account_changed');
    return { account, get };
  }

  async function poll(previous: GithubInboxState | null, signal?: AbortSignal): Promise<GithubInboxPoll> {
    if (previous && now() < previous.nextPollAt) return { kind: 'deferred', state: previous };

    let baseline = previous;
    let interval: number | null = null;
    let retryAt = 0;
    const schedule = () => Math.max(retryAt, now() + (interval ?? previous?.pollIntervalSeconds ?? defaultPollInterval) * 1_000);
    try {
      const { account, get } = await session(previous?.account.id, response => {
        retryAt = Math.max(retryAt, retryTime(response, now()));
        const offered = seconds(response.headers.get('x-poll-interval'));
        if (offered) interval = Math.max(interval ?? 0, offered);
      }, signal);
      baseline = previous ?? { account, lastModified: null, refreshAt: 0, nextPollAt: 0, pollIntervalSeconds: defaultPollInterval };

      const headers = new Headers();
      if (baseline.lastModified && now() < baseline.refreshAt) headers.set('If-Modified-Since', baseline.lastModified);
      const notifications = new Map<string, GithubInboxNotification>();
      let lastModified: string | null = null;
      let more = true;

      for (let page = 1; more; page++) {
        const response = await get(`/notifications?all=true&is_done=false&per_page=${pageSize}&page=${page}`, page === 1 ? headers : undefined);
        if (page === 1 && response.status === 304 && headers.has('If-Modified-Since')) {
          signal?.throwIfAborted();
          const state = { ...baseline, account, nextPollAt: schedule(), pollIntervalSeconds: interval ?? baseline.pollIntervalSeconds };
          return { kind: 'unchanged', state };
        }
        const rows = await json(response);
        if (!Array.isArray(rows)) throw new InboxError('invalid_response');
        more = nextPage(response.headers.get('link'), page);
        // A first-page validator cannot cover updates to other pages.
        if (page === 1 && !more) {
          const modified = response.headers.get('last-modified');
          if (modified && Number.isFinite(Date.parse(modified))) lastModified = modified;
        }
        for (const row of rows) {
          const notification = normalize(row, account);
          if (notifications.has(notification.id)) throw new InboxError('invalid_response');
          notifications.set(notification.id, notification);
        }
      }
      signal?.throwIfAborted();

      const observedAt = now();
      const state = { account, lastModified, refreshAt: observedAt + refreshIntervalMs, nextPollAt: schedule(), pollIntervalSeconds: interval ?? baseline.pollIntervalSeconds };
      return { kind: 'snapshot', snapshot: { account, observedAt, notifications: [...notifications.values()] }, state };
    } catch (error) {
      retryAt = schedule();
      const state = baseline && { ...baseline, refreshAt: 0, nextPollAt: retryAt, pollIntervalSeconds: interval ?? baseline.pollIntervalSeconds };
      return { kind: 'error', error: failure(error, signal), state, retryAt };
    }
  }

  /** Use a fresh `snapshot` result for promotion. This checks the subject's current obligation. */
  async function checkObligation(snapshot: GithubInboxSnapshot, id: string, signal?: AbortSignal): Promise<GithubInboxObligation> {
    const notification = snapshot.notifications.find(row => row.id === id);
    if (!notification) return { kind: 'no_current_obligation', checkedAt: now() };
    const { subject, repository, signal: reason } = notification;
    if (!subject || (reason !== 'review_request' && reason !== 'assignment')) return { kind: 'unverifiable', checkedAt: now() };

    let retryAt = 0;
    try {
      const { account, get } = await session(snapshot.account.id, response => { retryAt = Math.max(retryAt, retryTime(response, now())); }, signal);
      const endpoint = subject.kind === 'pull_request' ? 'pulls' : 'issues';
      const [owner, repo] = repository.fullName.split('/');
      if (!owner || !repo || !repositoryName.test(repository.fullName) || repo === '.' || repo === '..'
          || !Number.isSafeInteger(subject.number) || subject.number < 1) throw new InboxError('invalid_response');
      const entity = record(await json(await get(`/repos/${owner}/${repo}/${endpoint}/${subject.number}`)));
      signal?.throwIfAborted();
      if (entity.state === 'closed') return { kind: 'no_current_obligation', checkedAt: now() };
      if (entity.state !== 'open' || (endpoint === 'issues' && entity.pull_request)) throw new InboxError('invalid_response');

      if (reason === 'assignment') {
        const assigned = hasUser(entity.assignees, account.id);
        return { kind: assigned ? 'confirmed' : 'no_current_obligation', checkedAt: now() };
      }
      if (hasUser(entity.requested_reviewers, account.id)) return { kind: 'confirmed', checkedAt: now() };
      if (!Array.isArray(entity.requested_teams)) throw new InboxError('invalid_response');
      return { kind: entity.requested_teams.length ? 'team_membership_unknown' : 'no_current_obligation', checkedAt: now() };
    } catch (error) {
      return { kind: 'error', error: failure(error, signal), retryAt: Math.max(retryAt, now() + defaultPollInterval * 1_000) };
    }
  }

  return { poll, checkObligation };
}
