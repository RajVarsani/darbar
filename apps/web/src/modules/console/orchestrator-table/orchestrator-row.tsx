import { ArrowUpRight, CircleHalfTilt } from '@phosphor-icons/react';
import { memo } from 'react';
import { Link, useLocation } from 'wouter';
import { safeHttp } from '../../../lib/format/slack-text';
import { ago, isoSeconds } from '../../../lib/format/time';
import { IconLink } from '../../../ui/button/button';
import { DotColumns } from '../../../ui/dot-matrix/dot-columns';
import { DotMeter } from '../../../ui/dot-matrix/dot-meter';
import { ACTIVITY_DAYS, type ConsoleRow } from '../use-console-rows';
import styles from './orchestrator-table.module.css';

const Num = ({ n, tone }: { n: number; tone?: 'bad' }) => <td className={styles.num} data-zero={!n || undefined} data-tone={n ? tone : undefined}>{n}</td>;

export const OrchestratorRow = memo(function OrchestratorRow({ row, maxOpen }: { row: ConsoleRow; maxOpen: number }) {
  const [, navigate] = useLocation();
  const { o, open, byStatus, context } = row;
  const t3 = safeHttp(o.t3Link);
  const linear = safeHttp(o.linearUrl);
  return (
    <tr className={styles.row} onClick={() => navigate(`/o/${o.prefix}`)}>
      <th scope="row" className={styles.name}>
        <Link href={`/o/${o.prefix}`} onClick={e => e.stopPropagation()}>
          <span className={styles.title}>{o.name}</span>
          <span className={styles.prefix}>{o.prefix}</span>
        </Link>
      </th>
      <td>
        <span className={styles.open}>
          <span className={styles.openValue} data-zero={!open.length || undefined}>{open.length}</span>
          <span className={styles.openTrack}>{open.length ? <span className={styles.openFill} style={{ width: `${Math.max(6, (open.length / maxOpen) * 100)}%` }} /> : null}</span>
        </span>
      </td>
      <Num n={row.needsYou} />
      <Num n={byStatus.in_review} />
      <Num n={row.reviews} />
      <Num n={byStatus.blocked} tone="bad" />
      <Num n={o.counts.pendingFb} />
      <td>
        {context ? (
          <span className={styles.ctx}><DotMeter pct={context.pct} tone={context.pct >= 80 ? 'bad' : context.pct >= 60 ? 'warn' : 'green'} label={`T3 context ${context.pct}%`} /><span>{context.pct}%</span></span>
        ) : <span className={styles.none}>No thread</span>}
      </td>
      <td className={styles.activity}><DotColumns values={row.activity} rows={4} label={`Tasks updated per day, last ${ACTIVITY_DAYS} days`} /></td>
      <td className={styles.age}>{row.lastActivity ? ago(isoSeconds(row.lastActivity)) : ''}</td>
      <td className={styles.links} onClick={e => e.stopPropagation()}>
        {t3 ? <IconLink href={t3} size={36} label={`Open ${o.prefix} T3 thread`}><ArrowUpRight /></IconLink> : null}
        {linear ? <IconLink href={linear} size={36} label={`Open ${o.prefix} in Linear`}><CircleHalfTilt /></IconLink> : null}
      </td>
    </tr>
  );
});
