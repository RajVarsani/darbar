import { errorText } from '../../lib/api/client';
import { useInbox } from '../../lib/queries/use-inbox';
import { useOpenTasks, useOrchestrators, useRecentTasks, useSystem } from '../../lib/queries/use-orchestrators';
import { EmptyState } from '../../ui/empty-state/empty-state';
import { PhotoTile } from '../../ui/photo/photo-tile';
import { SkeletonRows } from '../../ui/skeleton/skeleton';
import { ActivityCard } from './cards/activity-card';
import { ContextCard } from './cards/context-card';
import { DeskCard } from './cards/desk-card';
import { OpenTasksCard } from './cards/open-tasks-card';
import { OrchestratorTable } from './orchestrator-table/orchestrator-table';
import { useConsoleRows } from './use-console-rows';
import styles from './console-page.module.css';

export function ConsolePage() {
  const orchestrators = useOrchestrators();
  const open = useOpenTasks();
  const recent = useRecentTasks();
  const system = useSystem();
  const inbox = useInbox();
  const { active, idle } = useConsoleRows({
    orchestrators: orchestrators.data,
    open: open.data?.tasks,
    recent: recent.data?.tasks,
    items: inbox.data?.items,
    threads: system.data?.ctxwatch?.threads,
  });
  const services = system.data?.services ?? [];
  const up = services.filter(s => s.ok).length;

  if (orchestrators.error) return <EmptyState title="Orchestrators unavailable">{errorText(orchestrators.error)}</EmptyState>;
  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <h1 className={styles.title}>Overview</h1>
        <span className={styles.sub}>{orchestrators.data ? `${active.length} orchestrators with open work` : ''}</span>
      </header>
      {!orchestrators.data || !open.data ? <SkeletonRows rows={6} height={80} /> : (
        <>
          <div className={styles.top}>
            <OpenTasksCard rows={active} />
            <DeskCard items={inbox.data?.items ?? []} />
          </div>
          <OrchestratorTable active={active} idle={idle} />
          <div className={styles.bottom}>
            <ActivityCard recent={recent.data?.tasks ?? []} />
            <ContextCard system={system.data} />
            <PhotoTile chip="Services" value={services.length ? `${up}/${services.length}` : '…'} sub={up === services.length ? 'All services up' : `${services.filter(s => !s.ok).map(s => s.name).join(', ')} down`} />
          </div>
        </>
      )}
    </div>
  );
}
