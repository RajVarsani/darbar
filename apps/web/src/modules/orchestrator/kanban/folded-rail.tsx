import type { TaskStatus } from '../../../lib/api/types';
import { STATUS_LABEL } from '../../../lib/format/labels';
import { StatusDot } from '../../../ui/glyphs/glyphs';
import { Pressable } from '../../../ui/pressable/pressable';
import { useDropTarget } from './kanban-column';
import styles from './kanban.module.css';

type Props = { status: TaskStatus; count: number; onOpen: () => void; onDrop: (ref: string) => void };

// a folded column: a slim target that still accepts drops and opens on press
export function FoldedRail({ status, count, onOpen, onDrop }: Props) {
  const { over, handlers } = useDropTarget(onDrop);
  return (
    <div className={styles.railSlot} {...handlers}>
      <Pressable className={styles.rail} data-over={over || undefined} aria-label={`${count} ${STATUS_LABEL[status].toLowerCase()}. Open column`} onPress={onOpen}>
        <StatusDot status={status} />
        <span className={styles.railCount}>{count}</span>
        <span className={styles.railLabel}>{STATUS_LABEL[status]}</span>
      </Pressable>
    </div>
  );
}
