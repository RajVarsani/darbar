import type { InboxStatus, OrchestratorRef } from '../../../lib/api/types';
import { ago, isoSeconds } from '../../../lib/format/time';
import { Segmented } from '../../../ui/segmented/segmented';
import { Select } from '../../../ui/select/select';
import type { SourceFilter } from '../hooks/use-inbox-view';
import styles from './list.module.css';

type Props = {
  count: number;
  orchestrators: OrchestratorRef[];
  filter: SourceFilter;
  onFilter: (f: SourceFilter) => void;
  orchestrator: string;
  onOrchestrator: (p: string) => void;
};

export function syncText(s: InboxStatus | undefined) {
  if (!s) return '';
  if (!s.enabled) return 'Slack sync off';
  if (s.lastError) return 'Sync error';
  if (!s.lastSyncAt) return 'Waiting for first sync';
  const a = ago(isoSeconds(s.lastSyncAt));
  return a === 'now' ? 'Synced just now' : `Synced ${a} ago`;
}

export function ListHeader(p: Props) {
  return (
    <header className={styles.header}>
      <span className={styles.count}>{p.count} {p.count === 1 ? 'item' : 'items'}</span>
      <span />
      <Segmented label="Source" size="sm" value={p.filter} onChange={p.onFilter} options={[{ value: 'all', label: 'All' }, { value: 'dm', label: 'DMs' }, { value: 'thread', label: 'Threads' }]} />
      <Select scale="sm" className={styles.orchSelect} value={p.orchestrator} onChange={e => p.onOrchestrator(e.target.value)} aria-label="Orchestrator">
        <option value="">All orchestrators</option>
        {p.orchestrators.map(o => <option key={o.prefix} value={o.prefix}>{o.prefix}</option>)}
      </Select>
    </header>
  );
}
