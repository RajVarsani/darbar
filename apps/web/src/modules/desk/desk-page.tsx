import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearch } from 'wouter';
import { errorText } from '../../lib/api/client';
import { useHotkeys } from '../../lib/keys/use-hotkeys';
import { INBOX_KEY, useInbox } from '../../lib/queries/use-inbox';
import { fetcher } from '../../lib/api/fetcher';
import type { InboxItem } from '../../lib/api/types';
import { useDeskEvents } from '../../lib/queries/use-desk-events';
import { useOpenTasks } from '../../lib/queries/use-orchestrators';
import { openT3, t3Deeplink } from '../../lib/format/t3-link';
import { EmptyState } from '../../ui/empty-state/empty-state';
import { ErrorBoundary } from '../../ui/error-boundary/error-boundary';
import { SkeletonRows } from '../../ui/skeleton/skeleton';
import type { ComposerMode } from './composer/composer';
import { useDeskToast } from './hooks/use-desk-toast';
import { useItemActions } from './hooks/use-item-actions';
import { DeskBoard } from './board/desk-board';
import { BOARD, headline, whyLine, useDeskModel, type BoardView, type Row } from './model/desk-model';
import { ArchiveDrawer, type ArchiveRow } from '../../ui/archive/archive';
import { slackSeconds } from '../../lib/format/time';
import { AskPane } from './pane/ask-pane';
import { ItemPane, sourceHref } from './pane/item-pane';
import { copySource, moveSource, removeSource } from '../../lib/api/source-moves';
import { mutate } from 'swr';
import type { SourceDrag } from './sources/source-drag';
import { activeGroup, groupSources, lastTs } from './sources/source-groups';
import { slackActionsOn } from '../../lib/api/slack-actions';
import pane from './pane/pane.module.css';
import styles from './desk-page.module.css';

const RAJ = new Set(['Raj']);
type DeskUndo = { kind: 'done'; id: string; token: string } | { kind: 'merge'; target: string; sourceIds: string[]; from: string }
  | { kind: 'move' | 'copy'; from: string; target: string; moved: string[]; label: string };
const param = (k: string) => new URLSearchParams(location.search).get(k);
const openUrl = (href: string | null | undefined) => { if (href) window.open(href, '_blank', 'noopener,noreferrer'); };

export function DeskPage() {
  const { data, error, isLoading } = useInbox();
  useDeskEvents();
  useEffect(() => { const before = document.title; document.title = 'Court · Darbar'; return () => { document.title = before; }; }, []);
  const { data: open } = useOpenTasks();
  const actions = useItemActions();
  const search = useSearch();
  const [archiveOpen, setArchiveOpen] = useState(() => param('view') === 'done');
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(() => param('item'));
  const [paneOpen, setPaneOpen] = useState(() => !!param('item'));
  const [mode, setMode] = useState<ComposerMode>(null);
  const [sourceTab, setSourceTab] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const seenItem = useRef(param('item'));
  const { columns, counts, names, archived } = useDeskModel(data, query);
  const rows = useMemo(() => BOARD.flatMap(v => columns[v]), [columns]);
  const columnOf = (id: string | null): BoardView | null => id ? BOARD.find(v => columns[v].some(r => r.id === id)) ?? null : null;
  const archiveRows = useMemo<ArchiveRow[]>(() => archived.map(i => {
    // a closed item's `why` is how it closed, so the row leads with what it was about
    const title = headline(i, names);
    const how = whyLine(i, names);
    const where = i.sources.find(s => s.label !== 'Gabbar intake')?.label ?? '';
    return { id: i.id, title, meta: <span>{[where, i.taskRef, how].filter(Boolean).join(' · ')}</span>, seconds: slackSeconds(i.lastActivityTs), search: `${title} ${how} ${where} ${i.taskRef ?? ''} ${i.title}`.toLowerCase() };
  }), [archived, names]);
  const { show: showToast, takeUndo } = useDeskToast<DeskUndo>(u => void (u.kind === 'done' ? undo(u) : u.kind === 'merge' ? undoMerge(u) : undoSource(u)));

  const items = data?.items ?? [];
  const row = rows.find(r => r.id === selectedId);
  const linkedItem = !row && selectedId ? items.find(i => i.id === selectedId) : undefined;
  const item = row?.kind === 'item' ? row.item : linkedItem;
  const ask = row?.kind === 'ask' ? row.ask : undefined;
  const tasks = useMemo(() => new Map((open?.tasks ?? []).map(t => [t.shortId, t])), [open]);
  const task = item?.taskRef ? tasks.get(item.taskRef) : ask ? tasks.get(ask.taskRef) : undefined;

  // a link from the palette or another view (?item=) selects that item in its own view;
  // only a changed URL counts, so our own replaceState never fights the selection
  useEffect(() => {
    const id = new URLSearchParams(search).get('item');
    if (id === seenItem.current || !data) return;
    seenItem.current = id;
    if (!id || id === selectedId) return;
    const target = data.items.find(i => i.id === id);
    if (target) { setSelectedId(id); setPaneOpen(true); }
  }, [search, data, selectedId]);

  // keep a selection inside the visible rows
  useEffect(() => {
    if (!data || linkedItem) return;
    if (!selectedId || !rows.some(r => r.id === selectedId)) setSelectedId(rows[0]?.id ?? null);
  }, [data, rows, selectedId, linkedItem]);

  useEffect(() => {
    const url = new URL(location.href);
    if (selectedId) url.searchParams.set('item', selectedId); else url.searchParams.delete('item');
    url.searchParams.delete('view');
    history.replaceState(history.state, '', url);
  }, [selectedId]);

  useEffect(() => { setMode(null); setSourceTab(null); }, [selectedId]);

  function select(id: string) { setSelectedId(id); setPaneOpen(true); }
  function reveal(next: Row | undefined) {
    if (!next) return;
    setSelectedId(next.id);
    requestAnimationFrame(() => document.getElementById(`row-${next.id}`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' }));
  }
  // j/k inside the selected card's column
  function move(delta: number) {
    const lane = columnOf(selectedId) ?? BOARD.find(v => columns[v].length);
    if (!lane) return;
    const list = columns[lane];
    const at = list.findIndex(r => r.id === selectedId);
    reveal(list[Math.min(list.length - 1, Math.max(0, at + delta))]);
  }
  // h/l to the nearest column with cards, keeping the row position
  function across(delta: number) {
    const lane = columnOf(selectedId);
    const at = lane ? Math.max(0, columns[lane].findIndex(r => r.id === selectedId)) : 0;
    for (let i = (lane ? BOARD.indexOf(lane) : -1) + delta; i >= 0 && i < BOARD.length; i += delta) {
      const list = columns[BOARD[i]!];
      if (list.length) return reveal(list[Math.min(at, list.length - 1)]);
    }
  }
  function jump(v: BoardView) { reveal(columns[v][0]); }
  async function reopen(id: string) {
    const target = items.find(i => i.id === id);
    if (!target) return;
    try { await actions.setDone(target, false); setSelectedId(id); setPaneOpen(true); showToast('Reopened'); } catch (e) { showToast(errorText(e)); }
  }
  function back() {
    setPaneOpen(false);
    requestAnimationFrame(() => document.getElementById(`row-${selectedId}`)?.focus());
  }
  async function toggleDone() {
    if (!item || busy) return;
    const done = item.state !== 'done';
    const list = columns[columnOf(item.id) ?? 'mine'];
    const at = list.findIndex(r => r.id === item.id);
    const after = list[at + 1] ?? list[at - 1];
    setBusy(true);
    try {
      if (done && after) setSelectedId(after.id);
      const token = await actions.setDone(item, done);
      showToast(done ? 'Marked done' : 'Reopened', done && token ? { kind: 'done', id: item.id, token } : undefined);
    } catch (e) {
      setSelectedId(item.id);
      showToast(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  // drag-and-drop merge: the dragged item's sources move into the target; Undo splits them back out into one item
  async function mergeByDrop(fromId: string, toId: string) {
    const from = items.find(i => i.id === fromId);
    const to = items.find(i => i.id === toId);
    if (!from || !to || fromId === toId) return;
    const topic = headline(to, names);
    try {
      const target = await actions.merge(fromId, toId);
      if (selectedId === fromId) setSelectedId(target);
      showToast(`Merged into ${topic}`, { kind: 'merge', target, sourceIds: from.sources.map(src => src.id), from: fromId });
    } catch (e) { showToast(errorText(e)); }
  }
  // DAR-529: a source tab dropped on a card (or picked in its menu) moves, or with Option/Alt copies, to that item
  async function sourceAction(kind: 'move' | 'copy', drag: SourceDrag, targetId: string) {
    const to = items.find(i => i.id === targetId);
    const topic = to ? headline(to, names) : 'the matter';
    try {
      // the target's own sources before the drop: a source that folds into one of them must never be undone,
      // since undoing would delete or move the target's own thread (DAR-536)
      const before = await fetcher<InboxItem>(`/desk/items/${encodeURIComponent(targetId)}`).catch(() => to);
      const held = new Set((before?.sources ?? []).flatMap(x => [x.id, ...(x.absorbedIds ?? [])]));
      const moved: string[] = [];
      let folded = false;
      for (const sid of drag.sourceIds) {
        const res = await (kind === 'move' ? moveSource(drag.itemId, sid, targetId) : copySource(drag.itemId, sid, targetId));
        const id = typeof res?.sourceId === 'string' ? res.sourceId : sid;
        if (typeof res?.folded === 'boolean' ? res.folded : held.has(id)) folded = true;
        moved.push(id);
      }
      await mutate(INBOX_KEY);
      if (folded) showToast(`Folded into ${topic}'s existing thread`);
      else showToast(`${kind === 'move' ? 'Moved' : 'Copied'} ${drag.label} to ${topic}`, { kind, from: drag.itemId, target: targetId, moved, label: drag.label });
    } catch (e) { showToast(errorText(e)); }
  }
  async function undoSource(u: { kind: 'move' | 'copy'; from: string; target: string; moved: string[] }) {
    try {
      for (const sid of [...new Set(u.moved)]) {
        if (u.kind === 'move') await moveSource(u.target, sid, u.from); else await removeSource(u.target, sid);
      }
      await mutate(INBOX_KEY);
      showToast(u.kind === 'move' ? 'Moved back' : 'Copy removed');
    } catch (e) { showToast(errorText(e)); }
  }
  async function undoMerge(u: { target: string; sourceIds: string[] }) {
    let restored: string | null = null;
    try {
      for (const sid of u.sourceIds) {
        const id = await actions.split(u.target, sid);
        if (!restored) restored = id; else await actions.merge(id, restored);
      }
      if (restored) setSelectedId(restored);
      showToast('Split back out');
    } catch (e) { showToast(errorText(e)); }
  }
  async function undo(u: { id: string; token: string }) {
    try { await actions.undo(u.id, u.token); setSelectedId(u.id); showToast('Restored'); } catch (e) { showToast(errorText(e)); }
  }
  const openMode = (m: Exclude<ComposerMode, null>) => { setPaneOpen(true); setMode(m); };
  // r with DAR-504 on: the Slack reply box of the open thread tab (the newest thread when another tab is open)
  function focusComposer() {
    if (!item) return;
    const groups = groupSources(item);
    if (activeGroup(groups, sourceTab)?.kind !== 'slack') {
      const thread = groups.filter(g => g.kind === 'slack').toSorted((a, b) => lastTs(b) - lastTs(a))[0];
      if (thread) setSourceTab(thread.key);
    }
    setPaneOpen(true);
    const box = () => document.querySelector<HTMLElement>('[data-pane] [data-slack-composer] textarea');
    // focus now when the thread tab is already open, so the next keystrokes land in the box, not on hotkeys
    if (box()) box()!.focus();
    else requestAnimationFrame(() => requestAnimationFrame(() => box()?.focus()));
  }

  useHotkeys({
    j: () => move(1),
    k: () => move(-1),
    arrowdown: () => move(1),
    arrowup: () => move(-1),
    h: () => across(-1),
    l: () => across(1),
    arrowleft: () => across(-1),
    arrowright: () => across(1),
    enter: () => { setPaneOpen(true); document.querySelector<HTMLElement>('[data-pane] textarea, [data-pane] button')?.focus(); },
    r: () => { if (ask) { setPaneOpen(true); document.querySelector<HTMLElement>('[data-pane] textarea')?.focus(); } else if (item?.sources.some(s => s.kind === 'slack')) { if (slackActionsOn()) focusComposer(); else openMode('reply'); } },
    s: () => { if (item && !item.taskRef && item.state !== 'done') openMode('send'); },
    w: () => { if (item && 'turn' in item && item.state !== 'done') openMode('wait'); },
    e: () => void toggleDone(),
    z: takeUndo,
    o: () => openUrl(item ? sourceHref(item, sourceTab) : null),
    t: () => openT3(t3Deeplink(task?.t3Link ?? ask?.t3Link)),
    '/': () => searchRef.current?.focus(),
    escape: () => {
      if (mode) setMode(null);
      else if (document.activeElement === searchRef.current) searchRef.current?.blur();
      else back();
    },
    ...Object.fromEntries(BOARD.map((v, i) => [String(i + 1), () => jump(v)])),
    'g a': () => setArchiveOpen(true),
  });

  if (error && !data) return <div className={styles.page}><EmptyState title="Court unavailable">{errorText(error)}</EmptyState></div>;

  return (
    <div className={styles.page} data-pane-open={paneOpen || undefined}>
      {isLoading && !data ? <div className={styles.loading}><SkeletonRows rows={8} height={56} /></div> : (
        <DeskBoard columns={columns} counts={counts} onArchive={() => setArchiveOpen(true)} onMerge={(a, b) => void mergeByDrop(a, b)} onSource={(k, d, t) => void sourceAction(k, d, t)} activeColumn={columnOf(selectedId)}
          query={query} onQuery={setQuery} searchRef={searchRef} selectedId={selectedId} onSelect={select} names={names} />
      )}
      <section className={pane.pane} data-pane aria-label="Selected">
        <ErrorBoundary resetKey={selectedId} fallback={<EmptyState title="Could not show this matter">Open the source to read it.</EmptyState>}>
          {ask ? <AskPane key={ask.id} ask={ask} onBack={back} />
            : item ? (
              <ItemPane item={item} task={task} allItems={items} names={names} orchestrators={data?.orchestrators ?? []} mode={mode} busy={busy}
                onMode={setMode} onDone={() => void toggleDone()} onBack={back} onSelect={id => setSelectedId(id)} rajNames={RAJ} sourceTab={sourceTab} onSourceTab={setSourceTab} onSourceAction={(k, d, t) => void sourceAction(k, d, t)} />
            ) : <p className={pane.emptyPane}>{data ? 'Nothing selected.' : ''}</p>}
        </ErrorBoundary>
      </section>
      <ArchiveDrawer noun="matters" rows={archiveRows} isOpen={archiveOpen} onClose={() => setArchiveOpen(false)} onOpen={id => { setSelectedId(id); setPaneOpen(true); }} onReopen={id => void reopen(id)} />
    </div>
  );
}
