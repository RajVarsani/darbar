import type { SubscriptionDestination, SubscriptionEvent } from './subscription-events.ts';

const apiOrigin = 'https://api.github.com';
const webOrigin = 'https://github.com';
const pageSize = 100;
const positiveId = /^[1-9]\d*$/;
export const prUrl = /^https:\/\/github\.com\/([a-z\d-]+\/[a-z\d_.-]+)\/pull\/([1-9]\d*)\/?$/i;

type JsonObject = Record<string, unknown>;

export interface GithubReviewSubscription {
  /** A fresh ID for each activation, resolved from a current explicit private link. */
  linkedAt?: number;
  id: string;
  destination: SubscriptionDestination;
  accountId: string;
  source: { key: string; url: string };
}

export interface GithubReviewCursor {
  scope: string;
  baselineAt: number;
  seenEventIds: string[];
}

/** A pinned, authenticated GitHub.com session. Use GET and refuse redirects. */
export interface GithubReviewReader {
  accountId: string;
  get(path: string, signal?: AbortSignal): Promise<Response>;
}

type GithubReviewPoll =
  | { kind: 'baseline' | 'events' | 'unchanged'; destination: SubscriptionDestination; cursor: GithubReviewCursor; events: SubscriptionEvent[] }
  | { kind: 'error'; code: 'scope' | 'http' | 'invalid_response' | 'interrupted' | 'transport'; status?: number };

class PollError extends Error {
  constructor(readonly code: Extract<GithubReviewPoll, { kind: 'error' }>['code'], readonly status?: number) {
    super(code);
  }
}

function record(value: unknown): JsonObject {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new PollError('invalid_response');
  return value as JsonObject;
}

function numericId(value: unknown): string {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) throw new PollError('invalid_response');
  return String(value);
}

function sourceRef(subscription: GithubReviewSubscription) {
  const url = prUrl.exec(subscription.source.url);
  const explicit = url && subscription.source.key === subscription.source.url;
  const key = /^github:github\.com:repo:([1-9]\d*):pull_request:([1-9]\d*)$/.exec(subscription.source.key);
  const { id, accountId, destination: { ownerId, projectId, workItemId } } = subscription;
  if (!url?.[1] || (!explicit && (!key?.[1] || key[2] !== url[2])) || !positiveId.test(accountId)
      || ![id, ownerId, projectId, workItemId].every(value => value.trim())) {
    throw new PollError('scope');
  }
  const slug = url[1].toLowerCase();
  if (slug.endsWith('/.') || slug.endsWith('/..')) throw new PollError('scope');
  return {
    repoId: key?.[1],
    number: url[2],
    webPath: `/${slug}/pull/${url[2]}`,
    apiPath: `/repos/${slug}/pulls/${url[2]}`,
    scope: JSON.stringify([id, ownerId, projectId, workItemId, accountId, subscription.source.key]),
  };
}

function matchesUrl(value: unknown, origin: string, path: string, hash = ''): value is string {
  const url = typeof value === 'string' ? URL.parse(value) : null;
  return !!url && url.origin === origin && !url.username && !url.password && !url.search
    && url.pathname.toLowerCase() === path && url.hash === hash;
}

function reviewOf(value: unknown, source: ReturnType<typeof sourceRef>, sourceKey: string): SubscriptionEvent | null {
  const row = record(value);
  if (row.state === 'PENDING' && row.submitted_at == null) return null;
  const id = numericId(row.id);
  const submittedAt = typeof row.submitted_at === 'string' ? Date.parse(row.submitted_at) : NaN;
  if (!Number.isFinite(submittedAt)
      || !matchesUrl(row.html_url, webOrigin, source.webPath, `#pullrequestreview-${id}`)
      || !matchesUrl(row.pull_request_url, apiOrigin, source.apiPath)) {
    throw new PollError('invalid_response');
  }
  const verdicts = {
    APPROVED: 'approved', CHANGES_REQUESTED: 'changes_requested', COMMENTED: 'commented', DISMISSED: 'dismissed',
  } as const;
  if (typeof row.state !== 'string' || !Object.hasOwn(verdicts, row.state)) throw new PollError('invalid_response');
  if (row.user === null) return null;
  const user = record(row.user);
  if (typeof user.login !== 'string' || !user.login || typeof user.type !== 'string') throw new PollError('invalid_response');
  if (user.type !== 'User' || /\[bot\]$/i.test(user.login) || user.login.toLowerCase() === 'ghost') return null;
  return {
    provider: 'github',
    providerEventId: `${sourceKey}:review:${id}`,
    sourceKey,
    sourceUrl: row.html_url,
    actor: { id: numericId(user.id), login: user.login },
    occurredAt: new Date(submittedAt).toISOString(),
    kind: 'review_submitted',
    verdict: verdicts[row.state as keyof typeof verdicts],
  };
}

function nextPage(link: string | null, page: number, source: ReturnType<typeof sourceRef>): boolean {
  if (!link) return false;
  let next = false;
  let last: number | undefined;
  const paths = [`${source.apiPath}/reviews`, `/repositories/${source.repoId}/pulls/${source.number}/reviews`];
  for (const part of link.split(/,\s*(?=<)/)) {
    const match = /^\s*<([^>]+)>;\s*rel="([a-z]+)"\s*$/.exec(part);
    if (!match?.[1]) throw new PollError('invalid_response');
    if (match[2] !== 'next' && match[2] !== 'last') continue;
    const url = URL.parse(match[1]);
    const target = url?.searchParams.get('page');
    if (!url || url.origin !== apiOrigin || url.username || url.password || url.hash
        || !paths.includes(url.pathname.toLowerCase()) || url.searchParams.getAll('page').length !== 1
        || !target || !positiveId.test(target) || !Number.isSafeInteger(Number(target))
        || url.searchParams.getAll('per_page').length !== 1 || url.searchParams.get('per_page') !== String(pageSize)) {
      throw new PollError('invalid_response');
    }
    if (match[2] === 'next') {
      if (next || Number(target) !== page + 1) throw new PollError('invalid_response');
      next = true;
    } else {
      if (last !== undefined) throw new PollError('invalid_response');
      last = Number(target);
    }
  }
  if (last !== undefined && (last < page || next !== (last > page))) throw new PollError('invalid_response');
  return next;
}

async function responseJson(response: Response): Promise<unknown> {
  if (response.status !== 200) {
    await response.body?.cancel();
    throw new PollError('http', response.status);
  }
  try {
    return await response.json();
  } catch (error) {
    if (error instanceof SyntaxError) throw new PollError('invalid_response');
    throw error;
  }
}

/**
 * Explicit links use their creation time. Readers without a link timestamp take a silent first baseline.
 * On success, compare-and-swap the loaded cursor and enqueue events together, after
 * rechecking the private link, subscription and destination. Use subscriptionDeliveryKey
 * for idempotent insertion into the private T3 outbox. Errors leave the cursor intact.
 */
export async function pollGithubReviews(
  reader: GithubReviewReader,
  subscription: GithubReviewSubscription,
  cursor: GithubReviewCursor | null,
  { signal, now = Date.now }: { signal?: AbortSignal; now?: () => number } = {},
): Promise<GithubReviewPoll> {
  try {
    signal?.throwIfAborted();
    const source = sourceRef(subscription);
    if (reader.accountId !== subscription.accountId || (cursor && cursor.scope !== source.scope)) throw new PollError('scope');
    const baselineAt = cursor?.baselineAt ?? subscription.linkedAt ?? Math.floor(now() / 1_000) * 1_000;
    const pull = record(await responseJson(await reader.get(source.apiPath, signal)));
    if ((source.repoId && numericId(record(record(pull.base).repo).id) !== source.repoId)
        || numericId(pull.number) !== source.number || !matchesUrl(pull.html_url, webOrigin, source.webPath)) {
      throw new PollError('scope');
    }

    source.repoId = numericId(record(record(pull.base).repo).id);
    const seen = new Set(cursor?.seenEventIds);
    const events: SubscriptionEvent[] = [];
    for (let page = 1; ; page++) {
      signal?.throwIfAborted();
      const response = await reader.get(`${source.apiPath}/reviews?per_page=${pageSize}&page=${page}`, signal);
      const rows = await responseJson(response);
      if (!Array.isArray(rows) || rows.length > pageSize || (page > 1 && rows.length === 0)) {
        throw new PollError('invalid_response');
      }
      for (const row of rows) {
        const event = reviewOf(row, source, subscription.source.key);
        if (!event || Date.parse(event.occurredAt) < baselineAt || seen.has(event.providerEventId)) continue;
        seen.add(event.providerEventId);
        if (cursor || subscription.linkedAt !== undefined) events.push(event);
      }
      if (!nextPage(response.headers.get('link'), page, source)) break;
      if (!rows.length) throw new PollError('invalid_response');
    }

    signal?.throwIfAborted();
    events.sort((left, right) => left.occurredAt.localeCompare(right.occurredAt)
      || left.providerEventId.localeCompare(right.providerEventId));
    return {
      kind: events.length ? 'events' : cursor === null ? 'baseline' : 'unchanged',
      destination: subscription.destination,
      cursor: cursor && events.length === 0 ? cursor : { scope: source.scope, baselineAt, seenEventIds: [...seen] },
      events,
    };
  } catch (error) {
    if (signal?.aborted) return { kind: 'error', code: 'interrupted' };
    if (error instanceof PollError) {
      return error.status === undefined ? { kind: 'error', code: error.code } : { kind: 'error', code: error.code, status: error.status };
    }
    return { kind: 'error', code: 'transport' };
  }
}
