import { CaretRight } from '@phosphor-icons/react';
import { AnimatePresence, motion } from 'motion/react';
import { memo, useState } from 'react';
import type { Feedback, Task } from '../../../lib/api/types';
import { STATUS_LABEL } from '../../../lib/format/labels';
import { ago, isoSeconds } from '../../../lib/format/time';
import { rise } from '../../../lib/motion/spec';
import { askOpen } from '../../../lib/work/agents';
import { StatusDot } from '../../../ui/glyphs/glyphs';
import { LaneCard } from '../../../ui/kanban/lane';
import { Pressable } from '../../../ui/pressable/pressable';
import { HoverTip } from '../../../ui/tooltip/tip';
import { Markdown } from '../../../ui/markdown/markdown';
import { isOpenFeedback } from '../hooks/use-board-model';
import { ReviewPips } from './review-pips';
import styles from './kanban.module.css';

type Props = { task: Task; reviews: Task[]; feedback: Feedback[]; subtasks: Task[]; selected: string | null; onOpen: (ref: string) => void };

const DISPATCH_STALE_MS = 15 * 60 * 1000;
const SUBS = rise(-4);
const BUG = new Set(['bug', 'regression']);

// title first, then one muted line: ID · assignee · age; asks and blockers get one line of their own
export const TaskCard = memo(function TaskCard({ task, reviews, feedback, subtasks, selected, onOpen }: Props) {
  const [open, setOpen] = useState(false);
  const openFb = feedback.filter(isOpenFeedback).length;
  const asking = askOpen(task);
  const dispatched = !!task.dispatchedAt && (task.status === 'todo' || task.status === 'backlog');
  const late = dispatched && Date.now() - Date.parse(task.dispatchedAt!) > DISPATCH_STALE_MS;
  const age = ago(isoSeconds(task.updatedAt));
  const doneSubs = subtasks.filter(s => s.status === 'done' || s.status === 'cancelled').length;
  // native drag lives on the plain <li>; motion's own onDragStart is its pan gesture, not the DOM event
  return (
    <li
      className={styles.slot}
      draggable
      onDragStart={e => { e.dataTransfer.setData('text/x-task', task.shortId); e.dataTransfer.effectAllowed = 'move'; }}
    >
      <LaneCard id={`task-${task.shortId}`} selected={selected === task.shortId} onPress={() => onOpen(task.shortId)}>
        <span className={styles.cardTitle}>{task.title}</span>
        {asking ? <span className={styles.line} data-tone="ask"><Markdown inline text={task.ask!.text} /></span> : null}
        {task.status === 'blocked' && task.blocker ? <span className={styles.line}><Markdown inline text={task.blocker} /></span> : null}
        <span className={styles.meta}>
          {BUG.has(task.type) ? <HoverTip className={styles.bug} content={task.type === 'bug' ? 'Bug' : 'Regression'}><i aria-label={task.type} /></HoverTip> : null}
          <span className={styles.id}>{task.shortId}</span>
          {task.assignee ? <span className={styles.who}>{task.assignee}</span> : null}
          {dispatched ? <span data-bad={late || undefined}>sent {ago(isoSeconds(task.dispatchedAt!))}</span> : null}
          {openFb ? <span data-warn="">{openFb} feedback</span> : null}
          <ReviewPips reviews={reviews} />
          <time className={styles.age}>{age}</time>
        </span>
      </LaneCard>
      {subtasks.length ? (
        <div className={styles.subs}>
          <Pressable className={styles.subToggle} aria-expanded={open} onPress={() => setOpen(o => !o)}>
            <CaretRight className={styles.caret} data-open={open || undefined} aria-hidden="true" />
            {subtasks.length} subtask{subtasks.length === 1 ? '' : 's'}
            {doneSubs ? <span className={styles.subDone}>{doneSubs} done</span> : null}
          </Pressable>
          <AnimatePresence initial={false}>
            {open ? (
              <motion.ul className={styles.subList} initial={SUBS.initial} animate={SUBS.animate} exit={SUBS.exit} transition={SUBS.transition}>
                {subtasks.map(s => (
                  <li key={s._id}>
                    <Pressable id={`task-${s.shortId}`} className={styles.sub} data-selected={selected === s.shortId || undefined} onPress={() => onOpen(s.shortId)}>
                      <StatusDot status={s.status} size={7} />
                      <span className={styles.subTitle}>{s.title}</span>
                      <HoverTip className={styles.subId} content={STATUS_LABEL[s.status]}>{s.shortId}</HoverTip>
                    </Pressable>
                  </li>
                ))}
              </motion.ul>
            ) : null}
          </AnimatePresence>
        </div>
      ) : null}
    </li>
  );
});
