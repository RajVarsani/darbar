import { Disclosure } from '@heroui/react';
import { motion } from 'motion/react';
import type { Task, TaskStatus } from '../../../lib/api/types';
import { STATUS_LABEL } from '../../../lib/format/labels';
import { ago, isoSeconds } from '../../../lib/format/time';
import { row as ROW } from '../../../lib/motion/spec';
import { askOpen } from '../../../lib/work/agents';
import { CountBadge } from '../../../ui/badge/count-badge';
import { StatusDot } from '../../../ui/glyphs/glyphs';
import { Glide } from '../../../ui/motion/glide';
import { Pressable } from '../../../ui/pressable/pressable';
import styles from './task-list.module.css';

export const SHOWN: TaskStatus[] = ['blocked', 'in_review', 'qa', 'in_progress', 'todo'];
const FOLDED: { key: string; label: string; statuses: TaskStatus[] }[] = [
  { key: 'backlog', label: 'Backlog', statuses: ['backlog'] },
  { key: 'closed', label: 'Done', statuses: ['done', 'cancelled'] },
];

type Props = { tasks: Task[]; selected: string | null; onSelect: (ref: string) => void; onOpen: (ref: string) => void };

// the visible order j/k walks: asks first, then open tasks by status
export function listOrder(tasks: Task[]) {
  const asks = tasks.filter(askOpen);
  const rest = SHOWN.flatMap(s => tasks.filter(t => t.status === s && !askOpen(t)).toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt)));
  return [...asks, ...rest];
}

export function TaskList({ tasks, selected, onSelect, onOpen }: Props) {
  const asks = tasks.filter(askOpen);
  const row = (t: Task) => <TaskRow key={t._id} task={t} selected={selected === t.shortId} onSelect={onSelect} onOpen={onOpen} />;
  return (
    <div className={styles.list}>
      {asks.length ? (
        <section aria-label="Asks you">
          <h3 className={styles.head} data-tone="ask">Asks you</h3>
          <ul className={styles.rows}>{asks.map(row)}</ul>
        </section>
      ) : null}
      {SHOWN.map(s => {
        const group = tasks.filter(t => t.status === s && !askOpen(t)).toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        if (!group.length) return null;
        return (
          <section key={s} aria-label={STATUS_LABEL[s]}>
            <h3 className={styles.head}>{STATUS_LABEL[s]}</h3>
            <ul className={styles.rows}>{group.map(row)}</ul>
          </section>
        );
      })}
      {FOLDED.map(f => {
        const group = tasks.filter(t => f.statuses.includes(t.status)).toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        if (!group.length) return null;
        return (
          <Disclosure key={f.key} className={styles.fold}>
            <Disclosure.Heading>
              <Disclosure.Trigger className={styles.foldTrigger}>{f.label}<CountBadge n={group.length} /><Disclosure.Indicator /></Disclosure.Trigger>
            </Disclosure.Heading>
            <Disclosure.Content><Disclosure.Body className={styles.foldBody}><ul className={styles.rows}>{group.slice(0, 200).map(row)}</ul></Disclosure.Body></Disclosure.Content>
          </Disclosure>
        );
      })}
    </div>
  );
}

function TaskRow({ task, selected, onSelect, onOpen }: { task: Task; selected: boolean; onSelect: (ref: string) => void; onOpen: (ref: string) => void }) {
  const line = task.ask && !task.ask.answeredAt ? task.ask.text : task.now?.text ?? task.blocker ?? null;
  return (
    <motion.li layout="position" initial={ROW.initial} animate={ROW.animate} transition={ROW.transition}>
      <Pressable id={`task-${task.shortId}`} className={styles.row} data-selected={selected || undefined} onPress={() => { onSelect(task.shortId); onOpen(task.shortId); }}>
        {selected ? <Glide id="task-selection" tone="row" /> : null}
        <StatusDot status={task.status} />
        <span className={styles.id}>{task.shortId}</span>
        <span className={styles.title}>{task.title}</span>
        <span className={styles.who}>{task.assignee ?? ''}</span>
        <time className={styles.age}>{ago(isoSeconds(task.updatedAt))}</time>
        {line ? <span className={styles.line} data-tone={task.ask && !task.ask.answeredAt ? 'ask' : task.blocker && !task.now ? 'bad' : undefined}>{line}</span> : null}
      </Pressable>
    </motion.li>
  );
}
