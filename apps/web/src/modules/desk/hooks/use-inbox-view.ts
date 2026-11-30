import { useDeferredValue, useMemo, useState } from 'react';
import type { InboxItem, InboxPayload, ItemState } from '../../../lib/api/types';
import { SECTIONS } from '../../../lib/format/labels';
import { setSection, useSection } from './section-store';

export type SourceFilter = 'all' | 'dm' | 'thread';

function matches(i: InboxItem, filter: SourceFilter, q: string) {
  if (filter !== 'all' && !i.sources.some(s => s.kind === 'slack' && (filter === 'thread' ? !!s.threadTs : !s.threadTs))) return false;
  if (!q) return true;
  return [i.title, i.summary, i.why, i.project, i.taskRef, ...i.sources.map(s => s.label), ...i.messages.flatMap(m => [m.userName, m.text])]
    .some(s => s?.toLowerCase().includes(q));
}

export function useInboxView(data: InboxPayload | undefined) {
  const section = useSection();
  const [filter, setFilter] = useState<SourceFilter>('all');
  const [orchestrator, setOrchestrator] = useState('');
  const [query, setQuery] = useState('');
  const q = useDeferredValue(query.trim().toLowerCase());

  const filtered = useMemo(
    () => (data?.items ?? []).filter(i => (!orchestrator || i.project === orchestrator) && matches(i, filter, q)),
    [data, orchestrator, filter, q],
  );
  const counts = useMemo(() => {
    const c = Object.fromEntries(SECTIONS.map(s => [s, 0])) as Record<ItemState, number>;
    for (const i of filtered) c[i.state] += 1;
    return c;
  }, [filtered]);
  const list = useMemo(
    () => filtered.filter(i => i.state === section).toSorted((a, b) => Number(b.lastActivityTs) - Number(a.lastActivityTs)),
    [filtered, section],
  );

  return { section, setSection, filter, setFilter, orchestrator, setOrchestrator, query, setQuery, counts, list };
}
