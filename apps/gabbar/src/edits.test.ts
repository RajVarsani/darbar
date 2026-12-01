// DAR-538: Gabbar forwards Slack edits and deletes (message_changed, message_deleted, thread_broadcast edits) to the server. No Slack writes.
import { expect, test } from 'bun:test';
import { slackEditReport } from './edits';

test('message_changed in a thread forwards the new text with its thread', () => {
  expect(slackEditReport({ subtype: 'message_changed', channel: 'C0ABC', channel_type: 'channel',
    message: { ts: '1796040002.000000', thread_ts: '1796040000.000000', text: 'fixed typo', user: 'U0RAJ' },
    previous_message: { ts: '1796040002.000000', text: 'fixd typo' } })).toEqual({
    channel: 'C0ABC', channelType: 'channel', ts: '1796040002.000000', threadTs: '1796040000.000000', text: 'fixed typo', deleted: 'false',
  });
});

test('message_deleted forwards a delete with the thread from the previous message; a DM has no thread', () => {
  expect(slackEditReport({ subtype: 'message_deleted', channel: 'C0ABC', channel_type: 'channel', deleted_ts: '1796040002.000000',
    previous_message: { ts: '1796040002.000000', thread_ts: '1796040000.000000', text: 'helo' } })).toEqual({
    channel: 'C0ABC', channelType: 'channel', ts: '1796040002.000000', threadTs: '1796040000.000000', deleted: 'true',
  });
  expect(slackEditReport({ subtype: 'message_deleted', channel: 'D0ABC', channel_type: 'im', deleted_ts: '1796040002.000000', previous_message: { ts: '1796040002.000000', text: 'x' } }))
    .toEqual({ channel: 'D0ABC', channelType: 'im', ts: '1796040002.000000', deleted: 'true' });
});

test('a thread_broadcast edit forwards; an unfurl-only change, other subtypes and bad ids do not', () => {
  expect(slackEditReport({ subtype: 'message_changed', channel: 'C0ABC', channel_type: 'channel',
    message: { subtype: 'thread_broadcast', ts: '1796040003.000000', thread_ts: '1796040000.000000', text: 'also here, edited' },
    previous_message: { text: 'also here' } })?.text).toBe('also here, edited');
  expect(slackEditReport({ subtype: 'message_changed', channel: 'C0ABC', message: { ts: '1796040003.000000', text: 'same', attachments: [{}] }, previous_message: { text: 'same' } })).toBeNull();
  expect(slackEditReport({ subtype: 'channel_join', channel: 'C0ABC', ts: '1796040003.000000' })).toBeNull();
  expect(slackEditReport({ subtype: 'message_deleted', channel: 'nope', deleted_ts: '1796040002.000000' })).toBeNull();
  expect(slackEditReport({ subtype: 'message_deleted', channel: 'C0ABC', deleted_ts: 'x' })).toBeNull();
});
