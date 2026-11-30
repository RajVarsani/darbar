import { useMemo, useState } from 'react';
import type { Feedback } from '../../../lib/api/types';
import { ago, isoSeconds } from '../../../lib/format/time';
import { EmptyState } from '../../../ui/empty-state/empty-state';
import { Segmented } from '../../../ui/segmented/segmented';
import { isOpenFeedback } from '../hooks/use-board-model';
import styles from './views.module.css';

export function FeedbackView({ feedback, onOpen }: { feedback: Feedback[]; onOpen: (ref: string) => void }) {
  const [all, setAll] = useState(false);
  const rows = useMemo(() => feedback.filter(f => all || isOpenFeedback(f)).toSorted((a, b) => b.createdAt.localeCompare(a.createdAt)), [feedback, all]);
  return (
    <div className={styles.view}>
      <div className={styles.bar}>
        <Segmented label="Filter" size="sm" value={all ? 'all' : 'open'} onChange={v => setAll(v === 'all')} options={[{ value: 'open', label: 'Open' }, { value: 'all', label: 'All' }]} />
        <span className={styles.count}>{rows.length} rows</span>
      </div>
      {!rows.length ? <EmptyState title="No open feedback">Review-lane findings and historical feedback land here.</EmptyState> : (
        <ul className={[styles.scroll, styles.cards].join(' ')}>
          {rows.map(f => (
            <li key={f._id} className={styles.fb} data-open={isOpenFeedback(f) || undefined}>
              <p className={styles.fbHead}>
                <b className={styles.author}>{f.author}</b>
                <span className={styles.id}>{f.shortId}</span>
                <span className={styles.fbType}>{f.type}</span>
                <span className={styles.fbStatus} data-open={isOpenFeedback(f) || undefined}>{f.status.replace(/_/g, ' ')}</span>
                {f.taskShortId ? <button type="button" onClick={() => onOpen(f.taskShortId!)}>{f.taskShortId}</button> : <span />}
                <time>{ago(isoSeconds(f.createdAt))}</time>
              </p>
              <p className={styles.fbBody}>{f.body}</p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
