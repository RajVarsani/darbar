// DAR-483: whose turn a Desk item is. Pure, no database.
import { expect, test } from 'bun:test';
import { itemTurn, waitingReleased } from './desk-turn';

const RAJ = 'U0RAJ';
const msg = (ts: string, user: string, extra: Record<string, unknown> = {}) => ({ ts, user, userName: user, via: null as 'raj' | 'gabbar' | null, ...extra });
const slack = [{ kind: 'slack' }];
const turn = (item: Partial<Parameters<typeof itemTurn>[0]>, messages: ReturnType<typeof msg>[], ask = false) =>
  itemTurn({ state: 'needs_you', sources: slack, ...item }, messages, RAJ, ask).turn;

test('the other person spoke last: it is your turn', () => {
  expect(turn({}, [msg('1.000000', RAJ), msg('2.000000', 'U1')])).toBe('you');
});

test('Raj spoke last, directly or through Gabbar intake: it leaves Needs you', () => {
  expect(turn({}, [msg('1.000000', 'U1'), msg('2.000000', RAJ)])).toBe('them');
  expect(turn({}, [msg('1.000000', 'U1'), msg('2.000000', 'U9', { via: 'raj' })])).toBe('them');
});

test('message order is by ts, not array order', () => {
  expect(turn({}, [msg('2.000000', RAJ), msg('1.000000', 'U1')])).toBe('them');
});

test('a Linear status echo with no thread and no ask is nothing owed', () => {
  const linear = [{ kind: 'linear', event: 'status' }];
  expect(turn({ sources: linear }, [])).toBe('none');
  expect(turn({ sources: [{ kind: 'linear', event: 'mention' }] }, [])).toBe('you');
  expect(turn({ sources: linear }, [], true)).toBe('agent');
});

test('with an orchestrator, closed, and needs routing', () => {
  expect(turn({ state: 'with_orchestrator' }, [msg('1.000000', 'U1')])).toBe('agent');
  expect(turn({ state: 'done' }, [msg('1.000000', 'U1')])).toBe('done');
  expect(turn({ state: 'needs_routing' }, [msg('1.000000', RAJ)])).toBe('you');
});

test('waiting on a person holds the item until that person posts after the wait began', () => {
  const waitingOn = { who: 'Ben', userId: 'U1', since: new Date(), sinceTs: '5.000000' };
  expect(turn({ waitingOn }, [msg('4.000000', 'U1')])).toBe('them'); // posted before the wait began
  expect(turn({ waitingOn }, [msg('6.000000', 'U2')])).toBe('them'); // someone else
  expect(turn({ waitingOn }, [msg('6.000000', 'U1')])).toBe('you'); // the awaited person replied
  expect(waitingReleased(waitingOn, [msg('6.000000', RAJ)], RAJ)).toBe(false);
});

test('without a user id the wait matches the display name exactly, ignoring case', () => {
  const w = { who: 'Ben Hale', userId: null, sinceTs: '5.000000' };
  expect(waitingReleased(w, [msg('6.000000', 'U1', { userName: 'ben hale' })])).toBe(true);
  expect(waitingReleased(w, [msg('6.000000', 'U1', { userName: 'Ben' })])).toBe(false);
});

test('an explicit reopen newer than the last message stays yours, a later message of Raj does not', () => {
  const messages = [msg('1.000000', 'U1'), msg('2.000000', RAJ)];
  expect(turn({ reopenedAtTs: '2.000000' }, messages)).toBe('you');
  expect(turn({ reopenedAtTs: '1.500000' }, messages)).toBe('them');
  expect(turn({ reopenedAtTs: '2.000000' }, [...messages, msg('3.000000', RAJ)])).toBe('them');
});

test('Raj filing something through Gabbar is not him having the last word', () => {
  const intake = msg('2.000000', RAJ, { via: 'raj', intake: true });
  expect(turn({}, [intake])).toBe('you');
  expect(turn({}, [msg('1.000000', 'U1'), intake])).toBe('you');
  expect(turn({}, [intake, msg('3.000000', RAJ)])).toBe('them'); // a real post after it still counts
});

test('an awaited person filing through Gabbar still releases the wait', () => {
  const w = { who: 'Ben', userId: 'U1', since: new Date(), sinceTs: '1.000000' };
  expect(turn({ waitingOn: w }, [msg('2.000000', 'U1', { intake: true })])).toBe('you');
});
