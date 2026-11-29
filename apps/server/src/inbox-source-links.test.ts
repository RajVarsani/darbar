import { Database } from 'bun:sqlite';
import { expect, test } from 'bun:test';
import { createInboxSourceLinks, inboxSourceKey } from './inbox-source-links';
import type { InboxSource } from './inbox-source-links';

const review = { provider: 'github', accountId: '123', threadId: '90071992547409930' } as const;
const slack = { provider: 'slack', workspaceId: 'T100', channelId: 'D101', askTs: '1760000000.123456' } as const;
const laterAsk = { ...slack, askTs: '1760000000.223456' };
const darbar = { provider: 'darbar', instanceId: 'local', kind: 'task', recordId: 'ABCDEF000000000000000001' } as const;
const linear = {
  provider: 'linear', workspaceId: 'AAAAAAAA-AAAA-AAAA-AAAA-AAAAAAAAAAAA', issueId: 'BBBBBBBB-BBBB-BBBB-BBBB-BBBBBBBBBBBB',
} as const;

test('identities survive display and URL changes and distinguish provider scopes, asks and record kinds', () => {
  expect(inboxSourceKey(review)).toBe('github:github.com:user:123:notification:90071992547409930');
  expect(inboxSourceKey({ ...review, accountId: '456' })).not.toBe(inboxSourceKey(review));
  expect(inboxSourceKey({ ...slack, workspaceId: 'T200' })).not.toBe(inboxSourceKey(slack));
  expect(inboxSourceKey(laterAsk)).not.toBe(inboxSourceKey(slack));
  expect(inboxSourceKey({ ...darbar, kind: 'feedback' })).not.toBe(inboxSourceKey(darbar));
  expect(inboxSourceKey({ ...darbar, recordId: darbar.recordId.toLowerCase() })).toBe(inboxSourceKey(darbar));
  expect(inboxSourceKey({
    ...linear, workspaceId: linear.workspaceId.toLowerCase(), issueId: linear.issueId.toLowerCase(),
  })).toBe(inboxSourceKey(linear));
  expect(() => inboxSourceKey({ ...review, threadId: '01' })).toThrow('Invalid inbox source identity');
});

test('stores explicit links and preserves a distinct Slack reply through changes to related work', () => {
  using db = new Database(':memory:');
  const links = createInboxSourceLinks(db, 'owner');
  links.link('review', review, 'same_obligation');
  links.link('review', slack, 'same_obligation');
  links.link('review', laterAsk, 'related');
  links.link('reply', laterAsk, 'same_obligation');
  links.link('review', darbar, 'related');
  links.link('review', linear, 'related');
  links.link('review', linear, 'related');

  expect(links.list('review')).toHaveLength(5);
  expect(() => links.link('review', laterAsk, 'same_obligation')).toThrow();
  expect(links.forSource(laterAsk)).toEqual([
    { workItemId: 'reply', relation: 'same_obligation' }, { workItemId: 'review', relation: 'related' },
  ]);
  expect(links.unlink('review', laterAsk)).toBe(true);
  expect(links.unlink('review', laterAsk)).toBe(false);
  expect(links.forSource(laterAsk)).toEqual([{ workItemId: 'reply', relation: 'same_obligation' }]);
  expect(links.list('reply')).toEqual([{ sourceKey: inboxSourceKey(laterAsk), relation: 'same_obligation' }]);

  links.link('review', slack, 'related');
  expect(links.list('review')).toContainEqual({ sourceKey: inboxSourceKey(slack), relation: 'related' });
});

test('isolates explicit links by private owner for every operation', () => {
  using db = new Database(':memory:');
  const owner = createInboxSourceLinks(db, 'owner');
  const other = createInboxSourceLinks(db, 'other');
  const sources: InboxSource[] = [review, slack, darbar, linear];
  for (const source of sources) owner.link('item', source, 'same_obligation');

  expect(other.list('item')).toEqual([]);
  expect(other.forSource(review)).toEqual([]);
  expect(other.unlink('item', review)).toBe(false);
  other.link('another-item', review, 'same_obligation');
  expect(owner.forSource(review)).toEqual([{ workItemId: 'item', relation: 'same_obligation' }]);
  expect(other.forSource(review)).toEqual([{ workItemId: 'another-item', relation: 'same_obligation' }]);
});
