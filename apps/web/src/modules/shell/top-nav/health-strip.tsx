import { useSystem } from '../../../lib/queries/use-orchestrators';
import styles from './top-nav.module.css';

export function HealthStrip() {
  const { data, error } = useSystem();
  if (error) return <span className={styles.health} data-bad>Status unavailable</span>;
  if (!data) return <span className={styles.health}>Checking…</span>;
  const down = data.services.filter(s => !s.ok);
  return (
    <span className={styles.health} data-bad={down.length > 0 || undefined} title={data.services.map(s => `${s.name}: ${s.detail}`).join('\n')}>
      <span className={styles.healthDots} aria-hidden="true">{data.services.map(s => <i key={s.name} data-ok={s.ok || undefined} />)}</span>
      {down.length ? `${down.map(s => s.name).join(', ')} down` : 'All services up'}
    </span>
  );
}
