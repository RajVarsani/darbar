import { ChatCenteredText, PaperPlaneTilt, Prohibit } from '@phosphor-icons/react';
import { motion } from 'motion/react';
import { memo } from 'react';
import type { Feedback, Task } from '../../../lib/api/types';
import { ago, isoSeconds } from '../../../lib/format/time';
import { card as CARD } from '../../../lib/motion/spec';
import { askOpen } from '../../../lib/work/agents';
import { TypeTag } from '../../../ui/glyphs/glyphs';
import { Pressable } from '../../../ui/pressable/pressable';
import { isOpenFeedback } from '../hooks/use-board-model';
import { ReviewPips } from './review-pips';
import styles from './kanban.module.css';

type Props = { task: Task; reviews: Task[]; feedback: Feedback[]; parent?: Task; selected: boolean; onOpen: (ref: string) => void };

const DISPATCH_STALE_MS = 15 * 60 * 1000;

export const TaskCard = memo(function TaskCard({ task, reviews, feedback, parent, selected, onOpen }: Props) {
  const openFb = feedback.filter(isOpenFeedback).length;
  const asking = askOpen(task);
  const line = asking ? task.ask!.text : task.now?.text ?? null;
  const dispatched = !!task.dispatchedAt && (task.status === 'todo' || task.status === 'backlog');
  const late = dispatched && Date.now() - Date.parse(task.dispatchedAt!) > DISPATCH_STALE_MS;
  const hasFoot = reviews.length || feedback.length || task.blocker || task.assignee || dispatched;
  // native drag lives on the plain <li>; motion's own onDragStart is its pan gesture, not the DOM event
  return (
    <li
      draggable
      onDragStart={e => { e.dataTransfer.setData('text/x-task', task.shortId); e.dataTransfer.effectAllowed = 'move'; }}
    >
      <motion.div layout="position" initial={CARD.initial} animate={CARD.animate} exit={CARD.exit} transition={CARD.transition}>
        <Pressable id={`task-${task.shortId}`} className={styles.card} data-selected={selected || undefined} onPress={() => onOpen(task.shortId)}>
          <span className={styles.cardTop}>
            <span className={styles.id}>{task.shortId}</span>
            {task.type !== 'feature' ? <TypeTag type={task.type} /> : null}
            {parent ? <span className={styles.parent}>in {parent.shortId}</span> : null}
          </span>
          <span className={styles.cardTitle}>{task.title}</span>
          {line ? <span className={styles.line} data-tone={asking ? 'ask' : undefined}>{line}</span> : null}
          {hasFoot ? (
            <span className={styles.cardFoot}>
              <ReviewPips reviews={reviews} />
              {dispatched ? <span className={styles.meta} data-bad={late || undefined}><PaperPlaneTilt aria-hidden="true" />{ago(isoSeconds(task.dispatchedAt!))}</span> : null}
              {feedback.length ? <span className={styles.meta} data-warn={openFb > 0 || undefined}><ChatCenteredText aria-hidden="true" />{openFb || feedback.length}</span> : null}
              {task.blocker ? <span className={styles.meta} data-bad="true"><Prohibit aria-hidden="true" />Blocked</span> : null}
              <span className={styles.assignee}>{task.assignee ?? ''}</span>
            </span>
          ) : null}
        </Pressable>
      </motion.div>
    </li>
  );
});
