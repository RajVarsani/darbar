import { ChatCenteredText, PaperPlaneTilt, Prohibit } from '@phosphor-icons/react';
import { memo } from 'react';
import type { Feedback, Task } from '../../../lib/api/types';
import { ago, isoSeconds } from '../../../lib/format/time';
import { TypeTag } from '../../../ui/glyphs/glyphs';
import { isOpenFeedback } from '../hooks/use-board-model';
import { ReviewPips } from './review-pips';
import styles from './kanban.module.css';

type Props = { task: Task; reviews: Task[]; feedback: Feedback[]; parent?: Task; selected: boolean; onOpen: (ref: string) => void };

const DISPATCH_STALE_MS = 15 * 60 * 1000;

export const TaskCard = memo(function TaskCard({ task, reviews, feedback, parent, selected, onOpen }: Props) {
  const openFb = feedback.filter(isOpenFeedback).length;
  const dispatched = !!task.dispatchedAt && (task.status === 'todo' || task.status === 'backlog');
  const late = dispatched && Date.now() - Date.parse(task.dispatchedAt!) > DISPATCH_STALE_MS;
  const hasFoot = reviews.length || feedback.length || task.blocker || task.assignee || dispatched;
  return (
    <button
      type="button"
      id={`task-${task.shortId}`}
      className={styles.card}
      data-selected={selected || undefined}
      draggable
      onDragStart={e => { e.dataTransfer.setData('text/x-task', task.shortId); e.dataTransfer.effectAllowed = 'move'; }}
      onClick={() => onOpen(task.shortId)}
    >
      <span className={styles.cardTop}>
        <span className={styles.id}>{task.shortId}</span>
        {task.type !== 'feature' ? <TypeTag type={task.type} /> : null}
        {parent ? <span className={styles.parent} title={parent.title}>in {parent.shortId}</span> : null}
      </span>
      <span className={styles.cardTitle}>{task.title}</span>
      {hasFoot ? (
        <span className={styles.cardFoot}>
          <ReviewPips reviews={reviews} />
          {dispatched ? <span className={styles.meta} data-bad={late || undefined} title={late ? 'Dispatched with no in_progress report yet' : 'Dispatched, waiting for the builder'}><PaperPlaneTilt aria-hidden="true" />{ago(isoSeconds(task.dispatchedAt!))}</span> : null}
          {feedback.length ? <span className={styles.meta} data-warn={openFb > 0 || undefined} title={`${feedback.length} feedback, ${openFb} open`}><ChatCenteredText aria-hidden="true" />{openFb || feedback.length}</span> : null}
          {task.blocker ? <span className={styles.meta} data-bad title={task.blocker}><Prohibit aria-hidden="true" />Blocked</span> : null}
          <span className={styles.assignee}>{task.assignee ?? ''}</span>
        </span>
      ) : null}
    </button>
  );
});
