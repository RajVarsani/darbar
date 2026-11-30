import type { Task } from '../../../lib/api/types';
import { STATUS_LABEL } from '../../../lib/format/labels';
import styles from './kanban.module.css';

// one capsule per review lane, coloured by that lane's status
export function ReviewPips({ reviews }: { reviews: Task[] }) {
  if (!reviews.length) return null;
  const label = reviews.map(r => `${r.lane ?? 'review'}: ${STATUS_LABEL[r.status]}`).join(', ');
  return (
    <span className={styles.pips} title={label} aria-label={`Reviews: ${label}`}>
      {reviews.map(r => <i key={r._id} className={styles.pip} style={{ background: `var(--status-${r.status})` }} />)}
    </span>
  );
}
