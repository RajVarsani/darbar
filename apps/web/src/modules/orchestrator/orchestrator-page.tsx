import { Gear, ListBullets, TerminalWindow } from '@phosphor-icons/react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import useSWR from 'swr';
import { useParams, useSearch } from 'wouter';
import { errorText } from '../../lib/api/client';
import { fetcher } from '../../lib/api/fetcher';
import type { Task, TaskPage, TaskStatus } from '../../lib/api/types';
import { openT3, t3Deeplink } from '../../lib/format/t3-link';
import { ago, isoSeconds } from '../../lib/format/time';
import { useHotkeys } from '../../lib/keys/use-hotkeys';
import { fade, rise } from '../../lib/motion/spec';
import { useBoard } from '../../lib/queries/use-board';
import { useOrchestrators, useSystem } from '../../lib/queries/use-orchestrators';
import { askOpen } from '../../lib/work/agents';
import { Button } from '../../ui/button/button';
import { ArchiveButton, ArchiveDrawer, type ArchiveRow } from '../../ui/archive/archive';
import { STATUS_LABEL } from '../../lib/format/labels';
import { Pressable } from '../../ui/pressable/pressable';
import { EmptyState } from '../../ui/empty-state/empty-state';
import { SkeletonRows } from '../../ui/skeleton/skeleton';
import { Markdown } from '../../ui/markdown/markdown';
import { useBoardModel } from './hooks/use-board-model';
import { setTaskStatus } from './hooks/use-task-actions';
import { KANBAN, Kanban, cardsFor, nested } from './kanban/kanban';
import { LogDrawer } from './log/log-drawer';
import { SettingsSheet } from './settings-sheet';
import { TaskDetail } from './task-detail/task-detail';
import styles from './orchestrator-page.module.css';

const PANE = rise(4);
// the columns j/k/h/l walk, left to right; backlog stays folded
const WALK = KANBAN.filter(s => s !== 'backlog');
const param = (k: string) => new URLSearchParams(location.search).get(k);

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
  const [logOpen, setLogOpen] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);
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
  // the open task's card stays in view beside the pane, also on a deep link once the board loads
  const loaded = !!merged;
  useEffect(() => {
    if (openRef && loaded) requestAnimationFrame(() => document.getElementById(`task-${openRef}`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' }));
  }, [openRef, loaded]);

  const work = model.work;
  const archiveRows = useMemo<ArchiveRow[]>(() => work.filter(t => t.status === 'done' || t.status === 'cancelled').map(t => ({
    id: t.shortId,
    title: t.title,
    meta: <span>{[t.shortId, t.status === 'cancelled' ? STATUS_LABEL.cancelled : null, t.assignee].filter(Boolean).join(' · ')}</span>,
    seconds: isoSeconds(t.updatedAt),
    search: `${t.shortId} ${t.title} ${t.assignee ?? ''}`.toLowerCase(),
  })), [work]);
  const asks = useMemo(() => work.filter(askOpen), [work]);
  const columns = useMemo(() => WALK.map(s => cardsFor(model, s)).filter(list => list.length), [model]);
  const task = openRef ? model.byRef.get(openRef) : undefined;
  const nowTask = useMemo(() => work.filter(t => t.now?.text && t.status !== 'done' && t.status !== 'cancelled').toSorted((a, b) => b.now!.at.localeCompare(a.now!.at))[0], [work]);
  const ctx = (system.data?.ctxwatch?.threads ?? []).filter(t => t.project === orch?.prefix).toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
  const t3 = t3Deeplink(task?.t3Link ?? orch?.t3Link);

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
  // the column holding a ref's card; a nested subtask counts as its parent's card
  function columnAt(ref: string | null): [number, number] {
    const t = ref ? model.byRef.get(ref) : undefined;
    const card = t && nested(model, t) ? model.byId.get(t.parentTaskId!) : t;
    for (let c = 0; c < columns.length; c++) {
      const r = columns[c]!.findIndex(x => x._id === card?._id);
      if (r >= 0) return [c, r];
    }
    return [-1, -1];
  }
  // the selection moves on the board and, while the pane is open, the pane follows it
  function reveal(next: Task | undefined) {
    if (!next) return;
    setSelected(next.shortId);
    if (openRef) setOpenRef(next.shortId);
    requestAnimationFrame(() => document.getElementById(`task-${next.shortId}`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' }));
  }
  function step(delta: number) {
    const [c, r] = columnAt(selected);
    if (c < 0) return reveal(columns[0]?.[0]);
    const list = columns[c]!;
    reveal(list[Math.min(list.length - 1, Math.max(0, r + delta))]);
  }
  function across(delta: number) {
    const [c, r] = columnAt(selected);
    if (c < 0) return reveal(columns[0]?.[0]);
    const list = columns[c + delta];
    if (list) reveal(list[Math.min(Math.max(0, r), list.length - 1)]);
  }
  function open(ref: string) { setSelected(ref); setOpenRef(ref); }
  function back() {
    setOpenRef(null);
    requestAnimationFrame(() => document.getElementById(`task-${selected}`)?.focus());
  }

  useHotkeys({
    j: () => step(1),
    k: () => step(-1),
    arrowdown: () => step(1),
    arrowup: () => step(-1),
    h: () => across(-1),
    l: () => across(1),
    arrowleft: () => across(-1),
    arrowright: () => across(1),
    enter: () => { if (selected) { setOpenRef(selected); requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-pane] button')?.focus()); } },
    t: () => openT3(t3),
    ',': () => setSettings(true),
    'g l': () => setLogOpen(true),
    'g a': () => setArchiveOpen(true),
    escape: () => { if (task) back(); },
  });

  if (orchestrators.data && !orch) return <EmptyState title={`No orchestrator ${prefix}`}>Pick one from the sidebar or ⌘K.</EmptyState>;
  if (board.error) return <EmptyState title="Orchestrator unavailable">{errorText(board.error)}</EmptyState>;

  return (
    <div className={styles.page} data-pane-open={task ? '' : undefined}>
      <div className={styles.head}>
      <header className={styles.header}>
        <div className={styles.names}>
          <span className={styles.prefix}>{orch?.prefix ?? prefix.toUpperCase()}</span>
          <h1 className={styles.name}>{orch?.name ?? ''}</h1>
          {ctx ? <span className={styles.ctx}>{ctx.pct}% context</span> : null}
        </div>
        <div className={styles.tools}>
          <ArchiveButton noun="tasks" count={archiveRows.length} onPress={() => setArchiveOpen(true)} />
          {t3 ? <Button tone="ghost" size="sm" icon={<TerminalWindow />} hint="T" onPress={() => openT3(t3)}>T3</Button> : null}
          <Button tone="ghost" size="sm" icon={<ListBullets />} hint="G L" onPress={() => setLogOpen(true)}>Log</Button>
          <Button tone="ghost" size="sm" icon={<Gear />} hint="," onPress={() => setSettings(true)}>Settings</Button>
        </div>
      </header>
      {moveError ? <p className={styles.error} role="alert">{moveError}</p> : null}
      </div>
      {!merged ? <div className={styles.scroll}><SkeletonRows rows={6} height={44} /></div> : (
        <div className={styles.split} data-pane-open={task ? '' : undefined}>
          <motion.div className={styles.boardView} data-bare={!nowTask && !asks.length ? '' : undefined} initial={fade.initial} animate={fade.animate} transition={fade.transition}>
            {nowTask || asks.length ? (
            <div className={styles.top}>
              {nowTask ? <p className={styles.now}><Markdown inline text={nowTask.now!.text} /> <span className={styles.nowMeta}>{nowTask.shortId} · {ago(isoSeconds(nowTask.now!.at))} ago</span></p> : null}
              {asks.length ? (
                <section className={styles.asks} aria-label="Asks you">
                  <h3 className={styles.asksHead}>Asks you</h3>
                  <ul>
                    {asks.map(t => (
                      <li key={t._id}>
                        <Pressable className={styles.askRow} onPress={() => open(t.shortId)}>
                          <span className={styles.askId}>{t.shortId}</span>
                          <span className={styles.askText}><Markdown inline text={t.ask!.text} /></span>
                        </Pressable>
                      </li>
                    ))}
                  </ul>
                </section>
              ) : null}
            </div>
            ) : null}
            {work.length ? <Kanban model={model} selected={selected} onOpen={open} onMove={move} /> : <p className={styles.quiet}>No tasks.</p>}
          </motion.div>
          {task ? (
            <section className={styles.pane} data-pane aria-label={`Task ${task.shortId}`}>
              <AnimatePresence mode="wait" initial={false}>
                <motion.div key={task._id} className={styles.paneBody} initial={PANE.initial} animate={PANE.animate} exit={PANE.exit} transition={PANE.transition}>
                  <TaskDetail task={task} model={model} events={merged.events} onClose={back} onOpen={open} onMove={move} />
                </motion.div>
              </AnimatePresence>
            </section>
          ) : null}
        </div>
      )}
      <ArchiveDrawer noun="tasks" rows={archiveRows} isOpen={archiveOpen} onClose={() => setArchiveOpen(false)}
        onOpen={open}
        onReopen={r => { const t = model.byRef.get(r); if (t) void move(t, 'todo').catch(() => undefined); }} />
      <LogDrawer events={merged?.events ?? []} isOpen={logOpen} onClose={() => setLogOpen(false)} />
      <SettingsSheet orch={orch} isOpen={settings} onClose={() => setSettings(false)} />
    </div>
  );
}
