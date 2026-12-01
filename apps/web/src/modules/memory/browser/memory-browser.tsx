import { AnimatePresence } from 'motion/react';
import { useDeferredValue, useMemo, useState } from 'react';
import { errorText } from '../../../lib/api/client';
import type { Orchestrator } from '../../../lib/api/types';
import { EmptyState } from '../../../ui/empty-state/empty-state';
import { Search } from '../../../ui/field/field';
import { SkeletonRows } from '../../../ui/skeleton/skeleton';
import { Segmented } from '../../../ui/segmented/segmented';
import { Select } from '../../../ui/select/select';
import { MemoryNode } from './memory-node';
import { memoryKey, useMemoryList, type TrustFilter } from './use-memory';
import styles from './memory.module.css';

const ALL = '__all';
const TYPES = ['decision', 'gotcha', 'person', 'service', 'repo', 'project', 'preference', 'reference'];
const TRUST: [TrustFilter, string][] = [['all', 'All'], ['observed', 'Needs review'], ['verified', 'Verified']];

type Props = { orchestrators: Orchestrator[]; fixedProject?: string; initialQuery?: string };

export function MemoryBrowser({ orchestrators, fixedProject, initialQuery = '' }: Props) {
  const [trust, setTrust] = useState<TrustFilter>('all');
  const [type, setType] = useState('');
  const [project, setProject] = useState(fixedProject ?? '');
  const [query, setQuery] = useState(initialQuery);
  const q = useDeferredValue(query.trim().toLowerCase());
  const key = memoryKey(trust, project || null, type);
  const { data, error, isLoading, mutate } = useMemoryList(key);
  const review = useMemoryList(memoryKey('observed', project || null, ''));
  const prefixById = useMemo(() => new Map(orchestrators.map(o => [o._id, o.prefix])), [orchestrators]);

  const nodes = useMemo(() => (data?.nodes ?? [])
    .filter(n => !q || n.name.toLowerCase().includes(q) || n.observations.some(o => o.text.toLowerCase().includes(q)))
    .toSorted((a, b) => Number(b.trust === 'observed') - Number(a.trust === 'observed')), [data, q]);
  const pending = review.data?.total ?? 0;

  return (
    <div className={styles.browser}>
      <div className={styles.filters}>
        <Search label="Search memory" className={styles.search} value={query} onChange={setQuery} placeholder="Search names and facts…" />
        <Segmented label="Trust" size="sm" value={trust} onChange={setTrust} options={TRUST.map(([value, label]) => ({ value, label, count: value === 'observed' ? pending : undefined }))} />
        <Select label="Type" scale="sm" value={type || ALL} onChange={v => setType(v === ALL ? '' : v)}
          options={[{ value: ALL, label: 'All types' }, ...TYPES.map(t => ({ value: t, label: t }))]} />
        {fixedProject ? null : (
          <Select label="Scope" scale="sm" value={project || ALL} onChange={v => setProject(v === ALL ? '' : v)}
            options={[{ value: ALL, label: 'Global' }, ...orchestrators.map(o => ({ value: o.prefix, label: `${o.prefix} ${o.name}` }))]} />
        )}
        <span className={styles.total}>{data ? `${nodes.length} of ${data.total}` : ''}</span>
      </div>
      {error ? <EmptyState title="Memory unavailable">{errorText(error)}</EmptyState>
        : isLoading && !data ? <SkeletonRows rows={8} height={64} />
        : !nodes.length ? <EmptyState title={trust === 'observed' ? 'Nothing to review' : 'No facts match'}>{trust === 'observed' ? 'Facts extracted from Slack or GitHub wait here until you verify or dismiss them.' : 'Change the filters or search.'}</EmptyState>
        : (
          <ul className={styles.nodes}>
            <AnimatePresence initial={false}>{nodes.map(n => <MemoryNode key={n.id} node={n} scope={n.project ? prefixById.get(n.project) ?? 'Orchestrator' : 'Global'} onChanged={() => { void mutate(); void review.mutate(); }} />)}</AnimatePresence>
          </ul>
        )}
    </div>
  );
}
