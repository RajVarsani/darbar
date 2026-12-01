import { Gear, TerminalWindow } from '@phosphor-icons/react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import useSWR from 'swr';
import { useParams, useSearch } from 'wouter';
import { errorText } from '../../lib/api/client';
import { fetcher } from '../../lib/api/fetcher';
import type { Task, TaskPage, TaskStatus } from '../../lib/api/types';
import { safeHttp } from '../../lib/format/slack-text';
import { ago, isoSeconds } from '../../lib/format/time';
import { useHotkeys } from '../../lib/keys/use-hotkeys';
import { fade, rise } from '../../lib/motion/spec';
import { useBoard } from '../../lib/queries/use-board';
import { useOrchestrators, useSystem } from '../../lib/queries/use-orchestrators';
import { Button } from '../../ui/button/button';
import { EmptyState } from '../../ui/empty-state/empty-state';
import { SkeletonRows } from '../../ui/skeleton/skeleton';
import { useBoardModel } from './hooks/use-board-model';
import { setTaskStatus } from './hooks/use-task-actions';
import { TaskList, listOrder } from './list/task-list';
import { SettingsSheet } from './settings-sheet';
import { TaskDetail } from './task-detail/task-detail';
import styles from './orchestrator-page.module.css';

const VIEW = rise(6);
const param = (k: string) => new URLSearchParams(location.search).get(k);
const openUrl = (href: string | null | undefined) => { if (href) window.open(href, '_blank', 'noopener,noreferrer'); };

export function OrchestratorPage() {
  const { prefix = '' } = useParams<{ prefix: string }>();
  const search = useSearch();
  const orchestrators = useOrchestrators();
  const system = useSystem();
  const orch = orchestrators.data?.find(o => o.prefix === prefix.toUpperCase());
  const board = useBoard(orch?.capId);
  // the local tasks route carries DAR-483 `ask` and `now`, which share links strip
  const tasksKey = orch ? `/tasks?project=${encodeURIComponent(orch.prefix)}&limit=1000` : null;
  const local = useSWR<TaskPage>(tasksKey, fetcher, { refreshInterval: 20_000, keepPreviousData: true });
  const merged = useMemo(() => board.data ? { ...board.data, tasks: local.data?.tasks ?? board.data.tasks } : undefined, [board.data, local.data]);
  const model = useBoardModel(merged);
  const [selected, setSelected] = useState<string | null>(() => param('task'));
  const [openRef, setOpenRef] = useState<string | null>(() => param('task'));
  const [settings, setSettings] = useState(false);
  const [moveError, setMoveError] = useState<string | null>(null);
  const seenTask = useRef(param('task'));

  useEffect(() => {
    const ref = new URLSearchParams(search).get('task');
    if (ref === seenTask.current) return;
    seenTask.current = ref;
    if (ref && ref !== openRef) { setSelected(ref); setOpenRef(ref); }
  }, [search, openRef]);
  useEffect(() => {
    const url = new URL(location.href);
    if (openRef) url.searchParams.set('task', openRef); else url.searchParams.delete('task');
    url.searchParams.delete('view');
    history.replaceState(history.state, '', url);
  }, [openRef]);

  const work = model.work;
  const order = useMemo(() => listOrder(work), [work]);
  const task = openRef ? model.byRef.get(openRef) : undefined;
  const nowTask = useMemo(() => work.filter(t => t.now?.text && t.status !== 'done' && t.status !== 'cancelled').toSorted((a, b) => b.now!.at.localeCompare(a.now!.at))[0], [work]);
  const ctx = (system.data?.ctxwatch?.threads ?? []).filter(t => t.project === orch?.prefix).toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
  const t3 = safeHttp(task?.t3Link ?? orch?.t3Link);

  async function move(t: Task, status: TaskStatus) {
    setMoveError(null);
    try {
      await setTaskStatus(t, status);
      await Promise.all([local.mutate(), board.mutate()]);
    } catch (e) {
      setMoveError(`${t.shortId}: ${errorText(e)}`);
      throw e;
    }
  }
  function step(delta: number) {
    if (!order.length) return;
    const at = selected ? order.findIndex(t => t.shortId === selected) : -1;
    const next = order[Math.min(order.length - 1, Math.max(0, at + delta))];
    if (next) { setSelected(next.shortId); document.getElementById(`task-${next.shortId}`)?.scrollIntoView({ block: 'nearest' }); }
  }
  function back() {
    setOpenRef(null);
    requestAnimationFrame(() => document.getElementById(`task-${selected}`)?.focus());
  }

  useHotkeys({
    j: () => { if (!task) step(1); },
    k: () => { if (!task) step(-1); },
    arrowdown: () => { if (!task) step(1); },
    arrowup: () => { if (!task) step(-1); },
    enter: () => { if (!task && selected) setOpenRef(selected); },
    t: () => openUrl(t3),
    ',': () => setSettings(true),
    escape: () => { if (task) back(); },
  });

  if (orchestrators.data && !orch) return <EmptyState title={`No orchestrator ${prefix}`}>Pick one from the sidebar or ⌘K.</EmptyState>;
  if (board.error) return <EmptyState title="Orchestrator unavailable">{errorText(board.error)}</EmptyState>;

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={styles.names}>
          <span className={styles.prefix}>{orch?.prefix ?? prefix.toUpperCase()}</span>
          <h1 className={styles.name}>{orch?.name ?? ''}</h1>
          {ctx ? <span className={styles.ctx}>{ctx.pct}% context</span> : null}
        </div>
        <div className={styles.tools}>
          {t3 ? <Button tone="ghost" size="sm" icon={<TerminalWindow />} hint="T" onPress={() => openUrl(t3)}>T3</Button> : null}
          <Button tone="ghost" size="sm" icon={<Gear />} hint="," onPress={() => setSettings(true)}>Settings</Button>
        </div>
      </header>
      {moveError ? <p className={styles.error} role="alert">{moveError}</p> : null}
      {!merged ? <div className={styles.scroll}><SkeletonRows rows={6} height={44} /></div> : (
        <AnimatePresence mode="wait" initial={false}>
          {task ? (
            <motion.div key="detail" className={styles.detail} initial={VIEW.initial} animate={VIEW.animate} exit={VIEW.exit} transition={VIEW.transition}>
              <TaskDetail key={task._id} task={task} model={model} events={merged.events} onClose={back} onOpen={r => { setSelected(r); setOpenRef(r); }} onMove={move} />
            </motion.div>
          ) : (
            <motion.div key="list" className={styles.scroll} initial={fade.initial} animate={fade.animate} exit={fade.exit} transition={fade.transition}>
              <p className={styles.now} data-empty={!nowTask || undefined}>
                {nowTask ? <>{nowTask.now!.text} <span className={styles.nowMeta}>{nowTask.shortId} · {ago(isoSeconds(nowTask.now!.at))} ago</span></> : 'No now-line from the agent yet.'}
              </p>
              {order.length || work.length ? <TaskList tasks={work} selected={selected} onSelect={setSelected} onOpen={r => setOpenRef(r)} /> : <p className={styles.quiet}>No tasks.</p>}
              <section className={styles.log} aria-label="Log">
                <h3 className={styles.logHead}>Log</h3>
                <ol className={styles.logList}>
                  {merged.events.toSorted((a, b) => b.at.localeCompare(a.at)).slice(0, 80).map(e => (
                    <li key={e._id}><time dateTime={e.at}>{new Date(e.at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</time><span>{e.text}</span></li>
                  ))}
                </ol>
              </section>
            </motion.div>
          )}
        </AnimatePresence>
      )}
      <SettingsSheet board={merged} isOpen={settings} onClose={() => setSettings(false)} />
    </div>
  );
}
