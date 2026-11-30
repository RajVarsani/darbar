import { MagnifyingGlass } from '@phosphor-icons/react';
import { useDeferredValue, useMemo, useState } from 'react';
import { errorText } from '../../../lib/api/client';
import type { Orchestrator } from '../../../lib/api/types';
import { EmptyState } from '../../../ui/empty-state/empty-state';
import { SkeletonRows } from '../../../ui/skeleton/skeleton';
import { Segmented } from '../../../ui/segmented/segmented';
import { Select } from '../../../ui/select/select';
import { MemoryNode } from './memory-node';
import { memoryKey, useMemoryList, type TrustFilter } from './use-memory';
import styles from './memory.module.css';

const TYPES = ['decision', 'gotcha', 'person', 'service', 'repo', 'project', 'preference', 'reference'];
const TRUST: [TrustFilter, string][] = [['all', 'All'], ['observed', 'Needs review'], ['verified', 'Verified']];

type Props = { orchestrators: Orchestrator[]; fixedProject?: string };

export function MemoryBrowser({ orchestrators, fixedProject }: Props) {
  const [trust, setTrust] = useState<TrustFilter>('all');
  const [type, setType] = useState('');
  const [project, setProject] = useState(fixedProject ?? '');
  const [query, setQuery] = useState('');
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
        <label className={styles.search}>
          <MagnifyingGlass aria-hidden="true" />
          <span className="visually-hidden">Search memory</span>
          <input type="search" name="q" autoComplete="off" placeholder="Search names and facts…" value={query} onChange={e => setQuery(e.target.value)} />
        </label>
        <Segmented label="Trust" size="sm" value={trust} onChange={setTrust} options={TRUST.map(([value, label]) => ({ value, label, count: value === 'observed' ? pending : undefined }))} />
        <Select scale="sm" value={type} onChange={e => setType(e.target.value)} aria-label="Type">
          <option value="">All types</option>
          {TYPES.map(t => <option key={t} value={t}>{t}</option>)}
        </Select>
        {fixedProject ? null : (
          <Select scale="sm" value={project} onChange={e => setProject(e.target.value)} aria-label="Scope">
            <option value="">Global</option>
            {orchestrators.map(o => <option key={o.prefix} value={o.prefix}>{o.prefix} {o.name}</option>)}
          </Select>
        )}
        <span className={styles.total}>{data ? `${nodes.length} of ${data.total}` : ''}</span>
      </div>
      {error ? <EmptyState title="Memory unavailable">{errorText(error)}</EmptyState>
        : isLoading && !data ? <SkeletonRows rows={8} height={64} />
        : !nodes.length ? <EmptyState title={trust === 'observed' ? 'Nothing to review' : 'No facts match'}>{trust === 'observed' ? 'Facts extracted from Slack or GitHub wait here until you verify or dismiss them.' : 'Change the filters or search.'}</EmptyState>
        : (
          <ul className={styles.nodes}>
            {nodes.map(n => <MemoryNode key={n.id} node={n} scope={n.project ? prefixById.get(n.project) ?? 'Orchestrator' : 'Global'} onChanged={() => { void mutate(); void review.mutate(); }} />)}
          </ul>
        )}
    </div>
  );
}
