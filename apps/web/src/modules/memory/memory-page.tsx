import { useMemo } from 'react';
import useSWR from 'swr';
import { fetcher } from '../../lib/api/fetcher';
import type { MemoryList } from '../../lib/api/types';
import { useOrchestrators } from '../../lib/queries/use-orchestrators';
import { MetricColumns } from '../../ui/metrics/metric-columns';
import { MemoryBrowser } from './browser/memory-browser';
import { memoryKey } from './browser/use-memory';
import styles from './memory-page.module.css';

const TYPES = ['gotcha', 'project', 'preference', 'reference', 'decision'];

export function MemoryPage() {
  const { data } = useOrchestrators();
  const { data: all } = useSWR<MemoryList>(memoryKey('all', null, ''), fetcher);
  const { data: observed } = useSWR<MemoryList>(memoryKey('observed', null, ''), fetcher);
  const columns = useMemo(() => [
    { key: 'total', label: 'Global facts', value: all?.total ?? 0 },
    { key: 'observed', label: 'Needs review', value: observed?.total ?? 0 },
    ...TYPES.map(t => ({ key: t, label: t[0]!.toUpperCase() + t.slice(1), value: (all?.nodes ?? []).filter(n => n.type === t).length })),
  ], [all, observed]);
  return (
    <div className={styles.page}>
      <header className={styles.band}>
        <h1 className={styles.title}>Memory</h1>
        <div className={styles.metrics}><MetricColumns label="Memory counts" focus={(observed?.total ?? 0) > 0 ? 1 : 0} columns={columns} /></div>
      </header>
      <div className={styles.panel}><MemoryBrowser orchestrators={data ?? []} /></div>
    </div>
  );
}
