import type { InboxItemState, ItemWaitingOn, SlackInboxMessage } from '@darbar/core';

// DAR-483: whose turn an item is, computed from the thread and never stored.
//   you    Raj owes something
//   them   Raj spoke last, or he is waiting on a named person
//   agent  an orchestrator holds it
//   none   a status echo with no ask, nothing is owed
//   done   closed
export type Turn = 'you' | 'them' | 'agent' | 'none' | 'done';
// `intake` marks a message Raj filed through Gabbar: it reports a thing, it does not answer anyone
type Msg = Pick<SlackInboxMessage, 'ts' | 'user' | 'userName' | 'via'> & { intake?: boolean };

const isRaj = (m: Msg, owner: string) => (!!owner && m.user === owner) || m.via === 'raj';
const rajSpoke = (m: Msg, owner: string) => !m.intake && isRaj(m, owner);

/** the person Raj waits on has posted after the wait began */
export function waitingReleased(w: Pick<ItemWaitingOn, 'who' | 'userId' | 'sinceTs'>, messages: Msg[], owner = '') {
  const who = w.who.trim().toLowerCase();
  return messages.some(m => Number(m.ts) > Number(w.sinceTs) && !isRaj(m, owner) &&
    (w.userId ? m.user === w.userId : !!m.userName && m.userName.trim().toLowerCase() === who));
}

export function itemTurn(
  item: { state: InboxItemState; sources: { kind: string; event?: string }[]; waitingOn?: ItemWaitingOn | null; reopenedAtTs?: string | null },
  messages: Msg[],
  owner: string,
  hasOpenAsk: boolean,
): { turn: Turn; why: string; waitingOn: ItemWaitingOn | null } {
  const wait = item.waitingOn && !waitingReleased(item.waitingOn, messages, owner) ? item.waitingOn : null;
  const out = (turn: Turn, why: string) => ({ turn, why, waitingOn: wait });
  if (item.state === 'done') return out('done', 'Closed');
  if (wait) return out('them', `Waiting on ${wait.who}`);
  if (hasOpenAsk) return out('agent', 'An agent has an open ask');
  if (item.state === 'with_orchestrator') return out('agent', 'With the orchestrator');
  if (item.state === 'waiting') return out('them', 'Waiting on others');
  if (item.state !== 'needs_you') return out('you', 'Needs routing');
  const echo = !messages.length && item.sources.length > 0 &&
    item.sources.every(s => s.kind === 'linear' && s.event === 'status');
  if (echo) return out('none', 'Status echo, nothing asked');
  const last = messages.reduce<Msg | null>((a, m) => !a || Number(m.ts) >= Number(a.ts) ? m : a, null);
  // an explicit reopen newer than the last message is Raj saying it is still his
  const reopened = last && Number(item.reopenedAtTs ?? 0) >= Number(last.ts);
  if (last && !reopened && rajSpoke(last, owner)) return out('them', 'You spoke last');
  return out('you', 'They spoke last');
}
