import { useEffect, useState } from 'react';
import { useParams } from 'wouter';
import { errorText } from '../../lib/api/client';
import type { Task, TaskStatus } from '../../lib/api/types';
import { useBoard } from '../../lib/queries/use-board';
import { useOrchestrators } from '../../lib/queries/use-orchestrators';
import { useHotkeys } from '../../lib/keys/use-hotkeys';
import { EmptyState } from '../../ui/empty-state/empty-state';
import { SkeletonRows } from '../../ui/skeleton/skeleton';
import { MemoryBrowser } from '../memory/browser/memory-browser';
import { BoardHeader, type BoardView } from './header/board-header';
import { useBoardModel } from './hooks/use-board-model';
import { setTaskStatus } from './hooks/use-task-actions';
import { Kanban, KANBAN, cardsFor } from './kanban/kanban';
import { TaskDetail } from './task-detail/task-detail';
import { ActivityView } from './views/activity-view';
import { FeedbackView } from './views/feedback-view';
import { TaskTable } from './views/task-table';
import styles from './board-page.module.css';

const VIEWS: BoardView[] = ['board', 'list', 'feedback', 'memory', 'activity'];
const param = (k: string) => new URLSearchParams(location.search).get(k);
const initialView = (): BoardView => {
  const v = param('view');
  return v && (VIEWS.includes(v as BoardView) || v.startsWith('lane:')) ? v as BoardView : 'board';
};

export function BoardPage() {
  const { prefix = '' } = useParams<{ prefix: string }>();
  const orchestrators = useOrchestrators();
  const orch = orchestrators.data?.find(o => o.prefix === prefix.toUpperCase());
  const board = useBoard(orch?.capId);
  const model = useBoardModel(board.data);
  const [view, setView] = useState<BoardView>(initialView);
  const [selected, setSelected] = useState<string | null>(() => param('task'));
  useEffect(() => {
    const url = new URL(location.href);
    url.searchParams.set('view', view);
    if (selected) url.searchParams.set('task', selected); else url.searchParams.delete('task');
    history.replaceState(history.state, '', url);
  }, [view, selected]);
  const [moveError, setMoveError] = useState<string | null>(null);
  const task = selected ? model.byRef.get(selected) : undefined;

  async function move(t: Task, status: TaskStatus) {
    setMoveError(null);
    try {
      await board.mutate(async current => { await setTaskStatus(t, status); return current; }, {
        optimisticData: current => current ? { ...current, tasks: current.tasks.map(x => x._id === t._id ? { ...x, status } : x) } : current!,
        rollbackOnError: true,
        populateCache: false,
        revalidate: true,
      });
    } catch (e) {
      setMoveError(`${t.shortId}: ${errorText(e)}`);
      throw e;
    }
  }

  function step(delta: number) {
    const order = KANBAN.flatMap(s => cardsFor(model, s)).map(t => t.shortId);
    if (!order.length) return;
    const at = selected ? order.indexOf(selected) : -1;
    const next = order[Math.min(order.length - 1, Math.max(0, at + delta))];
    if (next) { setSelected(next); document.getElementById(`task-${next}`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
  }

  useHotkeys({
    ...Object.fromEntries(VIEWS.map((v, i) => [String(i + 1), () => setView(v)])),
    j: () => { if (view === 'board') step(1); },
    k: () => { if (view === 'board') step(-1); },
    escape: () => setSelected(null),
  });

  if (orchestrators.data && !orch) return <EmptyState title={`No orchestrator ${prefix}`}>Pick one from the sidebar.</EmptyState>;
  if (board.error) return <EmptyState title="Board unavailable">{errorText(board.error)}</EmptyState>;
  if (!board.data) return <div className={styles.page}><SkeletonRows rows={6} height={120} /></div>;

  const lane = view.startsWith('lane:') ? view.slice(5) : null;
  return (
    <div className={styles.page} data-detail={task ? '' : undefined}>
      <div className={styles.main}>
        <BoardHeader board={board.data} model={model} view={view} onView={v => setView(v)} />
        <div role="alert">{moveError ? <p className={styles.error}>{moveError}</p> : null}</div>
        {view === 'board' ? <Kanban model={model} selected={selected} compact={!!task} onOpen={setSelected} onMove={(t, s) => { void move(t, s).catch(() => undefined); }} /> : null}
        {view !== 'board' ? (
          <div className={styles.panel}>
          {view === 'list' ? <TaskTable rows={model.work} model={model} selected={selected} onOpen={setSelected} empty="No tasks" /> : null}
          {lane ? <TaskTable key={lane} rows={model.tasks.filter(t => t.type === 'review' && t.lane === lane)} model={model} selected={selected} onOpen={setSelected} empty="No reviews in this lane" /> : null}
          {view === 'feedback' ? <FeedbackView feedback={board.data.feedback} onOpen={setSelected} /> : null}
          {view === 'memory' ? <MemoryBrowser orchestrators={orchestrators.data ?? []} fixedProject={board.data.project.prefix} /> : null}
          {view === 'activity' ? <ActivityView events={board.data.events} /> : null}
          </div>
        ) : null}
      </div>
      {task ? <TaskDetail key={task._id} task={task} model={model} events={board.data.events} onClose={() => setSelected(null)} onOpen={setSelected} onMove={move} /> : null}
    </div>
  );
}
