import { expect, test } from 'bun:test';
import { createGithubInbox } from './github-inbox';
import type { GithubInboxPoll, GithubInboxRequest } from './github-inbox';

const start = Date.parse('2026-11-27T12:00:00Z');
const modified = 'Fri, 27 Nov 2026 12:00:00 GMT';
const nextLink = '<https://api.github.com/notifications?all=true&is_done=false&per_page=50&page=2>; rel="next"';
const list = '/notifications?all=true&is_done=false&per_page=50&page=';
const pull = '/repos/example/widgets/pulls/17';
const issue = '/repos/example/widgets/issues/17';

function thread(id: string, reason = 'review_requested', type = 'PullRequest', url = `https://api.github.com${type === 'Issue' ? issue : pull}`) {
  return {
    id, reason, repository: { id: 88, full_name: 'Example/Widgets', html_url: 'https://example.invalid/wrong' },
    subject: { type, url, title: `Synthetic ${id}`, latest_comment_url: 'https://example.invalid/comment' },
    updated_at: '2026-11-27T11:51:00Z', last_read_at: null, unread: true,
    url: 'https://example.invalid/thread',
  };
}

function fixture(respond: GithubInboxRequest, expectedAccountId?: string) {
  let clock = start;
  let accountId = 123;
  let login = 'example-user';
  const requests: { path: string; modified: string | null }[] = [];
  const inbox = createGithubInbox({
    ghCli: 'unused', expectedAccountId, now: () => clock,
    connect: async () => async (path, headers, signal) => {
      requests.push({ path, modified: headers.get('If-Modified-Since') });
      if (path === '/user') return Response.json({ id: accountId, login });
      return respond(path, headers, signal);
    },
  });
  return Object.assign(inbox, {
    requests, time: (value: number) => { clock = value; },
    useAccount: (id: number, name: string) => { accountId = id; login = name; },
  });
}

function snapshot(result: GithubInboxPoll) {
  expect(result.kind).toBe('snapshot');
  if (result.kind !== 'snapshot') throw new Error('Expected a snapshot');
  return result;
}

test('normalizes stable account and subject identities and keeps raw reasons as evidence', async () => {
  const { poll } = fixture(async () => Response.json([
    thread('90071992547409930'), thread('2', 'assign', 'Issue'), thread('3', 'mention', 'Issue'),
    thread('4', 'subscribed'), thread('5', 'review_requested', 'PullRequest', 'https://example.invalid/repos/example/widgets/pulls/17'),
    thread('6', 'ci_activity', 'CheckSuite'), thread('7', 'mention', 'Issue', 'https://api.github.com/repos/elsewhere/widgets/issues/17'),
  ]));
  const { notifications } = snapshot(await poll(null)).snapshot;
  const pr = notifications[0]!;
  expect(pr).toMatchObject({
    id: 'github:github.com:user:123:notification:90071992547409930', threadId: '90071992547409930',
    title: 'Synthetic 90071992547409930', url: 'https://github.com/example/widgets/pull/17',
    repository: { id: '88', fullName: 'example/widgets', url: 'https://github.com/example/widgets' },
    subject: { key: 'github:github.com:repo:88:pull_request:17', kind: 'pull_request', number: 17 },
    reason: 'review_requested', signal: 'review_request', unread: true, updatedAt: '2026-11-27T11:51:00.000Z', lastReadAt: null,
  });
  expect(notifications[1]!.subject).toEqual({ key: 'github:github.com:repo:88:issue:17', kind: 'issue', number: 17, url: 'https://github.com/example/widgets/issues/17' });
  expect(notifications.map(row => row.signal)).toEqual(['review_request', 'assignment', 'direct_mention', 'informational', 'informational', 'informational', 'informational']);
  expect(notifications.slice(4).every(row => row.subject === null && row.url === 'https://github.com/notifications')).toBe(true);
});

test('uses conditional polls and respects the interval from a 304, with a periodic full refresh', async () => {
  let listCalls = 0;
  const inbox = fixture(async () => {
    listCalls++;
    return listCalls === 2
      ? new Response(null, { status: 304, headers: { 'X-Poll-Interval': '180' } })
      : Response.json([thread('1')], { headers: { 'Last-Modified': modified, 'X-Poll-Interval': '120' } });
  });
  const first = snapshot(await inbox.poll(null));
  expect(first.state.nextPollAt).toBe(start + 120_000);
  expect(await inbox.poll(first.state)).toEqual({ kind: 'deferred', state: first.state });
  expect(inbox.requests.map(request => request.path)).toEqual(['/user', `${list}1`]);

  inbox.time(first.state.nextPollAt);
  const unchanged = await inbox.poll(first.state);
  expect(inbox.requests.at(-1)).toEqual({ path: `${list}1`, modified });
  expect(unchanged).toMatchObject({ kind: 'unchanged', state: { lastModified: modified, nextPollAt: start + 300_000 } });

  inbox.time(first.state.refreshAt);
  const refreshed = snapshot(await inbox.poll(unchanged.state));
  expect(inbox.requests.at(-1)).toEqual({ path: `${list}1`, modified: null });
  expect(refreshed.snapshot.notifications).toEqual(first.snapshot.notifications);
});

test('paginates a complete active snapshot and retries an interrupted page without advancing its validator', async () => {
  let attempt = 0;
  const inbox = fixture(async path => {
    if (path === `${list}1`) {
      attempt++;
      const headers = attempt === 1 ? new Headers({ 'Last-Modified': modified }) : new Headers({ link: nextLink, 'X-Poll-Interval': '90' });
      return Response.json([thread(attempt === 1 ? '1' : '2')], { headers });
    }
    return attempt === 2 ? new Response(null, { status: 429, headers: { 'Retry-After': '150' } }) : Response.json([thread('3')]);
  });
  const first = snapshot(await inbox.poll(null));
  inbox.time(first.state.nextPollAt);

  const failed = await inbox.poll(first.state);
  expect(failed).toMatchObject({ kind: 'error', error: { code: 'http', status: 429 }, state: { lastModified: modified }, retryAt: start + 210_000 });
  expect(inbox.requests.slice(-2)).toEqual([{ path: `${list}1`, modified }, { path: `${list}2`, modified: null }]);
  expect(await inbox.poll(failed.state)).toMatchObject({ kind: 'deferred' });

  inbox.time(start + 210_000);
  const retried = snapshot(await inbox.poll(failed.state));
  expect(inbox.requests.slice(-2)).toEqual([{ path: `${list}1`, modified: null }, { path: `${list}2`, modified: null }]);
  expect(retried.snapshot.notifications.map(row => row.threadId)).toEqual(['2', '3']);
  expect(retried.state.lastModified).toBeNull();
  expect(retried.state.pollIntervalSeconds).toBe(90);
});

test('rejects malformed data, unsafe next links and repeated rows rather than accepting partial snapshots', async () => {
  for (const link of [
    '<https://other.invalid/notifications?page=2>; rel="next"',
    '<https://api.github.com/user?page=2>; rel="next"',
    '<https://api.github.com/notifications?page=1>; rel="next"',
    '<https://api.github.com/notifications?page=2>; rel=next',
  ]) {
    const inbox = fixture(async () => Response.json([thread('1')], { headers: { link } }));
    expect(await inbox.poll(null)).toMatchObject({ kind: 'error', error: { code: 'invalid_response' } });
    expect(inbox.requests.map(request => request.path)).toEqual(['/user', `${list}1`]);
  }

  for (const secondPage of [[thread('1')], [{ ...thread('2'), updated_at: 'bad date' }]]) {
    const inbox = fixture(async path => path === `${list}1`
      ? Response.json([thread('1')], { headers: { link: nextLink } })
      : Response.json(secondPage));
    expect(await inbox.poll(null)).toMatchObject({ kind: 'error', error: { code: 'invalid_response' } });
  }
});

test('cancels a scan on interruption and does not publish its completed pages', async () => {
  const controller = new AbortController();
  const inbox = fixture(async () => {
    controller.abort();
    return Response.json([thread('1')], { headers: { link: nextLink, 'X-Poll-Interval': '75' } });
  });
  expect(await inbox.poll(null, controller.signal)).toMatchObject({ kind: 'error', error: { code: 'interrupted' }, retryAt: start + 75_000 });
  expect(inbox.requests.map(request => request.path)).toEqual(['/user', `${list}1`]);
});

test('pins checkpoints to a numeric account despite login renames and rejects silent account switches', async () => {
  const inbox = fixture(async () => Response.json([thread('1')]));
  const first = snapshot(await inbox.poll(null));
  inbox.useAccount(123, 'renamed-user');
  inbox.time(first.state.nextPollAt);
  const renamed = snapshot(await inbox.poll(first.state));
  expect(renamed.state.account.login).toBe('renamed-user');
  expect(renamed.snapshot.notifications[0]!.id).toBe(first.snapshot.notifications[0]!.id);

  inbox.useAccount(456, 'different-user');
  inbox.time(renamed.state.nextPollAt);
  expect(await inbox.poll(renamed.state)).toMatchObject({ kind: 'error', error: { code: 'account_changed' }, state: { account: { id: '123' } } });
  expect(inbox.requests.slice(-2).map(request => request.path)).toEqual([`${list}1`, '/user']);

  const other = snapshot(await inbox.poll(null));
  expect(other.snapshot.notifications[0]!.id).toBe('github:github.com:user:456:notification:1');
  expect(other.snapshot.notifications[0]!.subject?.key).toBe(first.snapshot.notifications[0]!.subject?.key);

  const configured = fixture(async () => { throw new Error('Unexpected notifications call'); }, '456');
  expect(await configured.poll(null)).toMatchObject({ kind: 'error', error: { code: 'account_changed' }, state: null });
});

test('sticky reasons survive newer updates without proving new review or mention obligations', async () => {
  let reviewed = false;
  const inbox = fixture(async path => {
    if (path === pull) return Response.json({ state: 'open', requested_reviewers: reviewed ? [] : [{ id: 123 }], requested_teams: [] });
    return Response.json([thread('1'), { ...thread('2', 'mention'), updated_at: reviewed ? '2026-11-27T12:00:12Z' : '2026-11-27T11:50:00Z' }]);
  });
  const first = snapshot(await inbox.poll(null));
  const reviewId = first.snapshot.notifications[0]!.id;
  expect(await inbox.checkObligation(first.snapshot, reviewId)).toMatchObject({ kind: 'confirmed' });

  reviewed = true;
  inbox.time(first.state.nextPollAt);
  const second = snapshot(await inbox.poll(first.state)).snapshot;
  expect(second.notifications.map(row => row.reason)).toEqual(['review_requested', 'mention']);
  expect(second.notifications[1]!.updatedAt).toBe('2026-11-27T12:00:12.000Z');
  expect(await inbox.checkObligation(second, reviewId)).toMatchObject({ kind: 'no_current_obligation' });
  expect(await inbox.checkObligation(second, second.notifications[1]!.id)).toMatchObject({ kind: 'unverifiable' });
});

test('checks assignments, closed subjects, team uncertainty, access failure, and active snapshot membership', async () => {
  let prStatus = Response.json({ state: 'open', requested_reviewers: [], requested_teams: [{ id: 900 }] });
  let issueStatus = { state: 'open', assignees: [{ id: 123 }] };
  const inbox = fixture(async path => {
    if (path === pull) return prStatus;
    if (path === issue) return Response.json(issueStatus);
    return Response.json([thread('1'), thread('2', 'assign', 'Issue')]);
  });
  const active = snapshot(await inbox.poll(null)).snapshot;
  const review = active.notifications[0]!.id;
  const assignment = active.notifications[1]!.id;
  expect(await inbox.checkObligation(active, review)).toMatchObject({ kind: 'team_membership_unknown' });
  expect(await inbox.checkObligation(active, assignment)).toMatchObject({ kind: 'confirmed' });
  issueStatus = { state: 'closed', assignees: [{ id: 123 }] };
  expect(await inbox.checkObligation(active, assignment)).toMatchObject({ kind: 'no_current_obligation' });
  prStatus = new Response(null, { status: 404 });
  expect(await inbox.checkObligation(active, review)).toMatchObject({ kind: 'error', error: { code: 'http', status: 404 } });

  const calls = inbox.requests.length;
  expect(await inbox.checkObligation({ ...active, notifications: [active.notifications[1]!] }, review)).toMatchObject({ kind: 'no_current_obligation' });
  expect(inbox.requests).toHaveLength(calls);
});
