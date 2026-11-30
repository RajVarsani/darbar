import { useMemo, useState } from 'react';
import type { Task } from '../../../lib/api/types';
import { CLOSED } from '../../../lib/format/labels';
import { ago, isoSeconds } from '../../../lib/format/time';
import { EmptyState } from '../../../ui/empty-state/empty-state';
import { StatusPill } from '../../../ui/glyphs/glyphs';
import { Segmented } from '../../../ui/segmented/segmented';
import type { BoardModel } from '../hooks/use-board-model';
import { ReviewPips } from '../kanban/review-pips';
import styles from './views.module.css';

type Filter = 'open' | 'closed' | 'all';
type Props = { rows: Task[]; model: BoardModel; selected: string | null; onOpen: (ref: string) => void; empty: string };

const PAGE = 200;

export function TaskTable({ rows, model, selected, onOpen, empty }: Props) {
  const [filter, setFilter] = useState<Filter>('open');
  const [limit, setLimit] = useState(PAGE);
  const shown = useMemo(() => rows
    .filter(t => filter === 'all' || (filter === 'open' ? !CLOSED.has(t.status) : CLOSED.has(t.status)))
    .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt)), [rows, filter]);
  return (
    <div className={styles.view}>
      <div className={styles.bar}>
        <Segmented label="Filter" size="sm" value={filter} onChange={setFilter} options={(['open', 'closed', 'all'] as Filter[]).map(f => ({ value: f, label: f[0]!.toUpperCase() + f.slice(1) }))} />
        <span className={styles.count}>{shown.length} rows</span>
      </div>
      {!shown.length ? <EmptyState title={empty} /> : (
        <div className={styles.scroll}>
          <table className={styles.table}>
            <thead><tr><th>ID</th><th>Title</th><th>Type</th><th>Reviews</th><th>Assignee</th><th>Status</th><th className={styles.right}>Updated</th></tr></thead>
            <tbody>
              {shown.slice(0, limit).map(t => (
                <tr key={t._id} data-selected={selected === t.shortId || undefined} onClick={() => onOpen(t.shortId)}>
                  <td className={styles.id}>{t.shortId}</td>
                  <td className={styles.titleCell}><button type="button" onClick={e => { e.stopPropagation(); onOpen(t.shortId); }}>{t.title}</button></td>
                  <td className={styles.muted}><span className={styles.type}>{t.type === 'review' ? t.lane ?? 'review' : t.type}</span></td>
                  <td><ReviewPips reviews={model.reviewsOf(t)} /></td>
                  <td className={styles.muted}>{t.assignee ?? ''}</td>
                  <td><StatusPill status={t.status} /></td>
                  <td className={[styles.muted, styles.right].join(' ')}>{ago(isoSeconds(t.updatedAt))}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {shown.length > limit ? <button type="button" className={styles.moreBtn} onClick={() => setLimit(l => l + PAGE)}>Show {Math.min(PAGE, shown.length - limit)} more</button> : null}
        </div>
      )}
    </div>
  );
}
