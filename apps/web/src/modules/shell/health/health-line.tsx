import { WarningCircle } from '@phosphor-icons/react';
import { useSystem } from '../../../lib/queries/use-orchestrators';
import styles from './health-line.module.css';

// silent while every service is up; one line naming what is down otherwise
export function HealthLine() {
  const { data, error } = useSystem();
  const down = data?.services.filter(s => !s.ok) ?? [];
  if (!error && !down.length) return null;
  return (
    <p className={styles.line} role="status">
      <WarningCircle aria-hidden="true" weight="fill" />
      {error ? 'Darbar status is unavailable' : down.map(s => `${s.name}: ${s.detail}`).join(' · ')}
    </p>
  );
}
