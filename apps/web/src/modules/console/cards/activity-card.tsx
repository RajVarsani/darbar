import type { Task } from '../../../lib/api/types';
import { perDay } from '../../../lib/format/time';
import { Card } from '../../../ui/card/card';
import { DotColumns } from '../../../ui/dot-matrix/dot-columns';
import { Strong, TipPill } from '../../../ui/tooltip/tip-pill';
import styles from './cards.module.css';

const DAYS = 14;

export function ActivityCard({ recent }: { recent: Task[] }) {
  const days = perDay(recent.map(t => t.updatedAt), DAYS);
  const total = days.reduce((a, b) => a + b, 0);
  const peak = days.indexOf(Math.max(...days));
  const dayName = (i: number) => {
    const d = new Date(); d.setDate(d.getDate() - (DAYS - 1 - i));
    return d.toLocaleDateString('en-GB', { weekday: 'short' });
  };
  const titles = days.map((n, i) => { const d = new Date(); d.setDate(d.getDate() - (DAYS - 1 - i)); return `${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}: ${n}`; });
  return (
    <Card title="Task updates, 14 days">
      <div className={styles.activity}>
        <span className={styles.big}>{total}</span>
        <span className={styles.matrix}>
          <TipPill parts={[<>Peak: <Strong>{dayName(peak)}</Strong></>]} />
          <DotColumns values={days} rows={6} label={`Task updates per day, last ${DAYS} days`} titles={titles} peak={peak} />
        </span>
        <span className={styles.side}>
          <span className={styles.sideLabel}>Today</span>
          <span className={styles.sideValue}>{days.at(-1)}</span>
        </span>
      </div>
    </Card>
  );
}
