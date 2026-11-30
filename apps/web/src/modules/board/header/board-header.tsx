import { ArrowUpRight, CircleHalfTilt, LinkSimple } from '@phosphor-icons/react';
import type { BoardPayload, TaskStatus } from '../../../lib/api/types';
import { STATUS_LABEL } from '../../../lib/format/labels';
import { safeHttp } from '../../../lib/format/slack-text';
import { IconLink } from '../../../ui/button/button';
import { MetricColumns } from '../../../ui/metrics/metric-columns';
import { Segmented } from '../../../ui/segmented/segmented';
import type { BoardModel } from '../hooks/use-board-model';
import styles from './board-header.module.css';

export type BoardView = 'board' | 'list' | 'feedback' | 'memory' | 'activity' | `lane:${string}`;

const BAND: TaskStatus[] = ['todo', 'in_progress', 'in_review', 'qa', 'blocked', 'done'];

type Props = { board: BoardPayload; model: BoardModel; view: BoardView; onView: (v: BoardView) => void };

export function BoardHeader({ board, model, view, onView }: Props) {
  const p = board.project;
  const t3 = safeHttp(p.t3Link);
  const linear = safeHttp(p.linearUrl);
  const counts = BAND.map(s => model.work.filter(t => t.status === s).length);
  const busiest = counts.slice(0, -1).indexOf(Math.max(...counts.slice(0, -1)));
  const views = [
    { value: 'board' as BoardView, label: 'Board', count: model.openWork },
    { value: 'list' as BoardView, label: 'List', count: model.work.length },
    { value: 'feedback' as BoardView, label: 'Feedback', count: model.openFeedback },
    { value: 'memory' as BoardView, label: 'Memory' },
    { value: 'activity' as BoardView, label: 'Activity' },
  ];
  const lanes = model.lanes.map(l => ({ value: `lane:${l.lane}` as BoardView, label: l.label ?? l.lane, count: l.open, title: `${l.label ?? l.lane} lane, run by ${l.manager}` }));
  return (
    <header className={styles.header}>
      <div className={styles.band}>
        <div className={styles.titles}>
          <span className={styles.prefix}>{p.prefix}</span>
          <h1 className={styles.title}>{p.name}</h1>
        </div>
        <div className={styles.metrics}>
          <MetricColumns label="Tasks by status" focus={busiest} columns={BAND.map((s, i) => ({ key: s, label: STATUS_LABEL[s], value: counts[i] ?? 0 }))} />
        </div>
      </div>
      <div className={styles.bar}>
        <Segmented label="View" value={view} onChange={onView} options={views} />
        {lanes.length ? <Segmented label="Review lanes" size="sm" value={view} onChange={onView} options={lanes} /> : null}
        <span className={styles.links}>
          {t3 ? <IconLink href={t3} size={40} label="Open T3 thread"><ArrowUpRight /></IconLink> : null}
          {linear ? <IconLink href={linear} size={40} label="Open in Linear"><CircleHalfTilt /></IconLink> : null}
          <IconLink href={`/p/${encodeURIComponent(p.capId)}`} size={40} label="Open read-only share link"><LinkSimple /></IconLink>
        </span>
      </div>
    </header>
  );
}
