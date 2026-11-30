import { useState } from 'react';
import type { TaskStatus } from '../../../lib/api/types';
import { STATUS_LABEL } from '../../../lib/format/labels';
import { StatusDot } from '../../../ui/glyphs/glyphs';
import styles from './kanban.module.css';

type Props = { status: TaskStatus; count: number; onOpen: () => void; onDrop: (ref: string) => void };

export function FoldedRail({ status, count, onOpen, onDrop }: Props) {
  const [over, setOver] = useState(false);
  return (
    <button
      type="button"
      className={styles.rail}
      data-over={over || undefined}
      onClick={onOpen}
      title={`${count} ${STATUS_LABEL[status].toLowerCase()}. Open column`}
      onDragOver={e => { if (e.dataTransfer.types.includes('text/x-task')) { e.preventDefault(); setOver(true); } }}
      onDragLeave={() => setOver(false)}
      onDrop={e => { e.preventDefault(); setOver(false); const ref = e.dataTransfer.getData('text/x-task'); if (ref) onDrop(ref); }}
    >
      <StatusDot status={status} />
      <span className={styles.railCount}>{count}</span>
      <span className={styles.railLabel}>{STATUS_LABEL[status]}</span>
    </button>
  );
}
