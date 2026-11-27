// DAR-436: the inbox's derived ticket state.
import { expect, test } from 'bun:test';
import { ticketState } from './slack-inbox';
import type { SlackInboxMessage } from '@darbar/core';

const msg = (ts: string, via: SlackInboxMessage['via']): SlackInboxMessage => ({ ts, user: 'U1', userName: 'x', text: 't', via });

test('someone else spoke last: needs_reply', () => {
  expect(ticketState({ messages: [msg('1.0', 'raj'), msg('2.0', null)], lastTs: '2.0', closedAtTs: null })).toBe('needs_reply');
});

test('raj or gabbar spoke last: waiting', () => {
  expect(ticketState({ messages: [msg('1.0', null), msg('2.0', 'raj')], lastTs: '2.0', closedAtTs: null })).toBe('waiting');
  expect(ticketState({ messages: [msg('1.0', null), msg('2.0', 'gabbar')], lastTs: '2.0', closedAtTs: null })).toBe('waiting');
});

test('closed at or after the last message: done; a newer message reopens it', () => {
  expect(ticketState({ messages: [msg('2.0', null)], lastTs: '2.0', closedAtTs: '2.0' })).toBe('done');
  expect(ticketState({ messages: [msg('2.0', null), msg('10.0', null)], lastTs: '10.0', closedAtTs: '2.0' })).toBe('needs_reply');
});
