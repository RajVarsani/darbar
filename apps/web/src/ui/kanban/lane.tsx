import { CaretLeft } from '@phosphor-icons/react';
import { motion } from 'motion/react';
import { useState, type CSSProperties, type DragEvent, type ReactNode } from 'react';
import { card as CARD } from '../../lib/motion/spec';
import { IconButton } from '../button/button';
import { Pressable } from '../pressable/pressable';
import styles from './lane.module.css';

// the shared kanban: a board of hairline columns, folded rails and compact cards (Desk, orchestrator)

export type DropHandlers = { onDragOver: (e: DragEvent) => void; onDragLeave: () => void; onDrop: (e: DragEvent) => void };

export function useDropTarget(type: string, onDrop?: (ref: string) => void) {
  const [over, setOver] = useState(false);
  const handlers: DropHandlers | undefined = onDrop ? {
    onDragOver: e => { if (e.dataTransfer.types.includes(type)) { e.preventDefault(); setOver(true); } },
    onDragLeave: () => setOver(false),
    onDrop: e => { e.preventDefault(); setOver(false); const ref = e.dataTransfer.getData(type); if (ref) onDrop(ref); },
  } : undefined;
  return { over, handlers };
}

export function LaneBoard({ columns, className, children, label }: { columns: string; className?: string; children: ReactNode; label?: string }) {
  return <div className={[styles.board, className].filter(Boolean).join(' ')} style={{ gridTemplateColumns: columns }} aria-label={label}>{children}</div>;
}

type ColumnProps = {
  label: string;
  mark?: ReactNode;
  count?: ReactNode;
  active?: boolean;
  over?: boolean;
  drop?: DropHandlers;
  onFold?: () => void;
  className?: string;
  children: ReactNode;
};

export function LaneColumn({ label, mark, count, active, over, drop, onFold, className, children }: ColumnProps) {
  return (
    <section className={[styles.column, className].filter(Boolean).join(' ')} data-over={over || undefined} data-active={active || undefined} aria-label={label} {...drop}>
      <header className={styles.head}>
        {mark ? <span className={styles.mark}>{mark}</span> : <span />}
        <h3>{label}</h3>
        <span className={styles.count}>{count}</span>
        {onFold ? <span className={styles.fold}><IconButton label={`Fold ${label}`} size={26} onPress={onFold}><CaretLeft /></IconButton></span> : null}
      </header>
      <ul className={styles.cards}>{children}</ul>
    </section>
  );
}

export const LaneNote = ({ children }: { children: ReactNode }) => <li className={styles.note}>{children}</li>;
export const LaneEmpty = ({ children }: { children: ReactNode }) => <li className={styles.empty}>{children}</li>;
export const LaneSub = ({ children }: { children: ReactNode }) => <li className={styles.sub}>{children}</li>;

type RailProps = { label: string; mark?: ReactNode; count: number; over?: boolean; drop?: DropHandlers; onOpen: () => void };

// a folded column: a slim target that opens on press and still takes drops
export function LaneRail({ label, mark, count, over, drop, onOpen }: RailProps) {
  return (
    <div className={styles.railSlot} {...drop}>
      <Pressable className={styles.rail} data-over={over || undefined} aria-label={`${count} ${label.toLowerCase()}. Open column`} onPress={onOpen}>
        {mark ?? <span />}
        <span className={styles.railCount}>{count}</span>
        <span className={styles.railLabel}>{label}</span>
      </Pressable>
    </div>
  );
}

type CardProps = { id?: string; layoutId?: string; selected?: boolean; tone?: string; onPress: () => void; className?: string; label?: string; children: ReactNode };

// a card that fades in and glides between columns; `tone` is a CSS colour for the per-source tint
export function LaneCard({ id, layoutId, selected, tone, onPress, className, label, children }: CardProps) {
  return (
    <motion.div layout="position" layoutId={layoutId} initial={CARD.initial} animate={CARD.animate} exit={CARD.exit} transition={CARD.transition}>
      <Pressable
        id={id}
        className={[styles.card, className].filter(Boolean).join(' ')}
        data-selected={selected || undefined}
        data-toned={tone ? '' : undefined}
        aria-current={selected || undefined}
        aria-label={label}
        style={tone ? { ['--card-tone' as string]: tone } as CSSProperties : undefined}
        onPress={onPress}
      >
        {children}
      </Pressable>
    </motion.div>
  );
}
