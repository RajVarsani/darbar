import type { TaskStatus } from '../../../lib/api/types';
import { STATUS_LABEL } from '../../../lib/format/labels';
import { StatusDot } from '../../../ui/glyphs/glyphs';
import { LaneRail, useDropTarget } from '../../../ui/kanban/lane';

type Props = { status: TaskStatus; count: number; onOpen: () => void; onDrop: (ref: string) => void };

export function FoldedRail({ status, count, onOpen, onDrop }: Props) {
  const { over, handlers } = useDropTarget('text/x-task', onDrop);
  return <LaneRail label={STATUS_LABEL[status]} mark={<StatusDot status={status} />} count={count} over={over} drop={handlers} onOpen={onOpen} />;
}
