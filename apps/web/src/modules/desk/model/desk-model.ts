import { useDeferredValue, useMemo } from 'react';
import type { DeskAsk, InboxItem, InboxPayload } from '../../../lib/api/types';
import { slackText } from '../../../lib/format/slack-text';

export type DeskView = 'mine' | 'agents' | 'people' | 'done';
export const VIEW_LABEL: Record<DeskView, string> = { mine: 'Needs you', agents: 'With orchestrators', people: 'Waiting on people', done: 'Done' };
export const VIEWS = Object.keys(VIEW_LABEL) as DeskView[];
// the board's columns; done items live in the Archive drawer, not on the board
export type BoardView = Exclude<DeskView, 'done'>;
export const BOARD: BoardView[] = ['mine', 'agents', 'people'];

export type Row =
  | { kind: 'item'; id: string; item: InboxItem; ts: number; group: 'you' | 'routing' | null }
  | { kind: 'ask'; id: string; ask: DeskAsk; ts: number; group: 'you' };

// the ask in plain words: triage's `why`, then its summary; raw Slack text only as a last resort
export function askLine(i: InboxItem, names: Record<string, string>) {
  return slackText(i.why || i.summary || i.title, names).trim() || 'Untitled';
}

// what the item is: the API's title first; the triage line only when there is no title
export function headline(i: InboxItem, names: Record<string, string>) {
  const topic = typeof i.topic === 'string' ? i.topic.trim() : '';
  return topic || slackText(i.title, names).trim() || askLine(i, names);
}

// the triage line under the headline, when it says something the headline does not
// a done or archived item: its living summary and next owner froze when it closed, so neither is shown
const closed = (i: InboxItem) => i.state === 'done' || viewOf(i) === 'done';

// DAR-540: the matter's completion criterion, as written by the triage or by Raj
export const doneWhenLine = (i: InboxItem) => (typeof i.doneWhen === 'string' ? i.doneWhen.trim() : '');

export function whyLine(i: InboxItem, names: Record<string, string>) {
  // DAR-521: once summaryAt is set, `summary` is the living one-line status; before that, and once closed, the ask/closing line
  const living = !closed(i) && i.summaryAt && typeof i.summary === 'string' ? slackText(i.summary, names).trim() : '';
  const why = living || askLine(i, names);
  return why !== headline(i, names) ? why : '';
}

// DAR-521 nextOwner in the pane header: 'raj' -> you, a first name, 'agent'; 'none' says nothing
export function ownerLine(i: InboxItem): string | null {
  const o = typeof i.nextOwner === 'string' ? i.nextOwner.trim() : '';
  if (!o || o === 'none' || closed(i)) return null;
  if (o === 'raj') return 'Waiting on you';
  if (o === 'agent') return 'With the agent';
  return `Waiting on ${o}`;
}

// DAR-483 `turn` when the server sends it, the stored state otherwise
export function viewOf(i: InboxItem): DeskView {
  if (i.turn) {
    if (i.turn === 'you') return 'mine';
    if (i.turn === 'agent') return 'agents';
    if (i.turn === 'them') return 'people';
    return 'done';
  }
  if (i.state === 'needs_you' || i.state === 'needs_routing') return 'mine';
  if (i.state === 'with_orchestrator') return 'agents';
  if (i.state === 'waiting') return 'people';
  return 'done';
}

const text = (i: InboxItem, names: Record<string, string>) =>
  [askLine(i, names), i.topic, i.title, i.summary, i.project, i.taskRef, i.waitingOn?.who, ...i.sources.map(s => s.label), ...i.messages.flatMap(m => [m.userName, m.text])]
    .join('\n').toLowerCase();

export type DeskColumns = Record<BoardView, Row[]>;

// every column at once for the board: newest first, Needs you keeps asks and routing apart
export function useDeskModel(data: InboxPayload | undefined, query: string) {
  const q = useDeferredValue(query.trim().toLowerCase());
  return useMemo(() => {
    const names = data?.names ?? {};
    const items = data?.items ?? [];
    const asks = data?.asks ?? [];
    const counts: Record<DeskView, number> = { mine: asks.length, agents: 0, people: 0, done: 0 };
    for (const i of items) counts[viewOf(i)] += 1;
    const hit = (i: InboxItem) => !q || text(i, names).includes(q);
    const askHit = (a: DeskAsk) => !q || `${a.taskRef} ${a.text} ${a.taskTitle} ${a.orchestratorName}`.toLowerCase().includes(q);
    const byTime = (a: Row, b: Row) => b.ts - a.ts;
    const itemRow = (i: InboxItem, group: 'you' | 'routing' | null): Row => ({ kind: 'item', id: i.id, item: i, ts: Number(i.lastActivityTs), group });
    const of = (v: DeskView) => items.filter(i => viewOf(i) === v && hit(i));
    const mine = of('mine');
    const you: Row[] = [
      ...asks.filter(askHit).map((a): Row => ({ kind: 'ask', id: a.id, ask: a, ts: Number(a.lastActivityTs), group: 'you' })),
      ...mine.filter(i => i.state !== 'needs_routing').map(i => itemRow(i, 'you')),
    ].toSorted(byTime);
    const routing = mine.filter(i => i.state === 'needs_routing').map(i => itemRow(i, 'routing')).toSorted(byTime);
    const columns: DeskColumns = {
      mine: [...you, ...routing],
      agents: of('agents').map(i => itemRow(i, null)).toSorted(byTime),
      people: of('people').map(i => itemRow(i, null)).toSorted(byTime),
    };
    // the archive ignores the board search; it has its own
    const archived = items.filter(i => viewOf(i) === 'done');
    return { columns, counts, names, archived };
  }, [data, q]);
}
