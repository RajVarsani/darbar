import type { SystemPayload } from '../../../lib/api/types';
import { ago, isoSeconds } from '../../../lib/format/time';
import { Card } from '../../../ui/card/card';
import { DotMeter } from '../../../ui/dot-matrix/dot-meter';
import styles from './cards.module.css';

export function ContextCard({ system }: { system: SystemPayload | undefined }) {
  const threads = (system?.ctxwatch?.threads ?? []).toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 6);
  return (
    <Card title="T3 context">
      <ul className={styles.threads}>
        {threads.map(t => (
          <li key={t.threadId}>
            <span className={styles.threadTitle} title={t.title}>{t.title}</span>
            <span className={styles.threadProject}>{t.project ?? ''}</span>
            <DotMeter pct={t.pct} steps={12} tone={t.pct >= 80 ? 'bad' : t.pct >= 60 ? 'warn' : 'green'} label={`${t.pct}% context`} />
            <span className={styles.threadPct}>{t.pct}%</span>
            <span className={styles.threadAge}>{ago(isoSeconds(t.updatedAt))}</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}
