import type { BoardEvent } from '../../../lib/api/types';
import { EmptyState } from '../../../ui/empty-state/empty-state';
import styles from './views.module.css';

const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
const time = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

export function ActivityView({ events }: { events: BoardEvent[] }) {
  if (!events.length) return <EmptyState title="No activity yet" />;
  const groups = new Map<string, BoardEvent[]>();
  for (const e of events) groups.set(day(e.at), [...(groups.get(day(e.at)) ?? []), e]);
  return (
    <div className={[styles.view, styles.scroll].join(' ')}>
      <p className={styles.note}>Latest {events.length} events</p>
      {[...groups].map(([d, list]) => (
        <section key={d} className={styles.day}>
          <h3>{d}</h3>
          <ol>{list.map(e => <li key={e._id}><time>{time(e.at)}</time><span>{e.text}</span></li>)}</ol>
        </section>
      ))}
    </div>
  );
}
