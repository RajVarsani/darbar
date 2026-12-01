import type { Task, TaskStatus } from '../../../lib/api/types';
import { STATUS_LABEL } from '../../../lib/format/labels';
import { StatusDot } from '../../../ui/glyphs/glyphs';
import { LaneColumn, LaneEmpty, LaneNote, useDropTarget } from '../../../ui/kanban/lane';
import type { BoardModel } from '../hooks/use-board-model';
import { TaskCard } from './task-card';

type Props = {
  status: TaskStatus;
  total: number;
  cards: Task[];
  model: BoardModel;
  selected: string | null;
  onOpen: (ref: string) => void;
  onDrop: (ref: string) => void;
  onFold?: () => void;
};

export function KanbanColumn({ status, total, cards, model, selected, onOpen, onDrop, onFold }: Props) {
  const { over, handlers } = useDropTarget('text/x-task', onDrop);
  return (
    <LaneColumn label={STATUS_LABEL[status]} mark={<StatusDot status={status} />} count={total || null} over={over} drop={handlers} onFold={onFold}>
      {cards.map(t => (
        <TaskCard
          key={t._id}
          task={t}
          reviews={model.reviewsOf(t)}
          feedback={model.feedbackOf(t)}
          parent={t.parentTaskId ? model.byId.get(t.parentTaskId) : undefined}
          selected={selected === t.shortId}
          onOpen={onOpen}
        />
      ))}
      {total > cards.length ? <LaneNote>Latest {cards.length} of {total}</LaneNote> : null}
      {!cards.length ? <LaneEmpty>No tasks</LaneEmpty> : null}
    </LaneColumn>
  );
}
