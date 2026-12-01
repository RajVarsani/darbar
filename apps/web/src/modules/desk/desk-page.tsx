import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearch } from 'wouter';
import { errorText } from '../../lib/api/client';
import { useHotkeys } from '../../lib/keys/use-hotkeys';
import { useInbox } from '../../lib/queries/use-inbox';
import { useOpenTasks } from '../../lib/queries/use-orchestrators';
import { openT3, t3Deeplink } from '../../lib/format/t3-link';
import { EmptyState } from '../../ui/empty-state/empty-state';
import { ErrorBoundary } from '../../ui/error-boundary/error-boundary';
import { SkeletonRows } from '../../ui/skeleton/skeleton';
import type { ComposerMode } from './composer/composer';
import { useDeskToast } from './hooks/use-desk-toast';
import { useItemActions } from './hooks/use-item-actions';
import { DeskBoard } from './board/desk-board';
import { VIEWS, useDeskModel, viewOf, type DeskView, type Row } from './model/desk-model';
import { AskPane } from './pane/ask-pane';
import { ItemPane, sourceHref } from './pane/item-pane';
import { activeGroup, groupSources, lastTs } from './sources/source-groups';
import { slackActionsOn } from '../../lib/api/slack-actions';
import pane from './pane/pane.module.css';
import styles from './desk-page.module.css';

const RAJ = new Set(['Raj']);
const param = (k: string) => new URLSearchParams(location.search).get(k);
const openUrl = (href: string | null | undefined) => { if (href) window.open(href, '_blank', 'noopener,noreferrer'); };

export function DeskPage() {
  const { data, error, isLoading } = useInbox();
  const { data: open } = useOpenTasks();
  const actions = useItemActions();
  const search = useSearch();
  const [doneOpen, setDoneOpen] = useState(() => param('view') === 'done');
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(() => param('item'));
  const [paneOpen, setPaneOpen] = useState(() => !!param('item'));
  const [mode, setMode] = useState<ComposerMode>(null);
  const [sourceTab, setSourceTab] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const seenItem = useRef(param('item'));
  const { columns, counts, names, doneTotal } = useDeskModel(data, query);
  // the columns h/l walks, left to right; Done joins once unfolded
  const lanes = useMemo(() => VIEWS.filter(v => v !== 'done' || doneOpen), [doneOpen]);
  const rows = useMemo(() => lanes.flatMap(v => columns[v]), [lanes, columns]);
  const columnOf = (id: string | null): DeskView | null => id ? lanes.find(v => columns[v].some(r => r.id === id)) ?? null : null;
  const { show: showToast, takeUndo } = useDeskToast(u => void undo(u));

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
    if (target) { if (viewOf(target) === 'done') setDoneOpen(true); setSelectedId(id); setPaneOpen(true); }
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
    const lane = columnOf(selectedId) ?? lanes.find(v => columns[v].length);
    if (!lane) return;
    const list = columns[lane];
    const at = list.findIndex(r => r.id === selectedId);
    reveal(list[Math.min(list.length - 1, Math.max(0, at + delta))]);
  }
  // h/l to the nearest column with cards, keeping the row position; walking into a folded Done opens it
  function across(delta: number) {
    const lane = columnOf(selectedId);
    const at = lane ? Math.max(0, columns[lane].findIndex(r => r.id === selectedId)) : 0;
    for (let i = (lane ? VIEWS.indexOf(lane) : -1) + delta; i >= 0 && i < VIEWS.length; i += delta) {
      const v = VIEWS[i]!;
      const list = columns[v];
      if (!list.length) continue;
      if (v === 'done') setDoneOpen(true);
      return reveal(list[Math.min(at, list.length - 1)]);
    }
  }
  function jump(v: DeskView) {
    if (v === 'done') setDoneOpen(true);
    reveal(columns[v][0]);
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
      showToast(done ? 'Marked done' : 'Reopened', done && token ? { id: item.id, token } : undefined);
    } catch (e) {
      setSelectedId(item.id);
      showToast(errorText(e));
    } finally {
      setBusy(false);
    }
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
    requestAnimationFrame(() => requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-pane] [data-slack-composer] textarea')?.focus()));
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
    ...Object.fromEntries(VIEWS.map((v, i) => [String(i + 1), () => jump(v)])),
  });

  if (error && !data) return <div className={styles.page}><EmptyState title="Desk unavailable">{errorText(error)}</EmptyState></div>;

  return (
    <div className={styles.page} data-pane-open={paneOpen || undefined}>
      {isLoading && !data ? <div className={styles.loading}><SkeletonRows rows={8} height={56} /></div> : (
        <DeskBoard columns={columns} counts={counts} doneTotal={doneTotal} doneOpen={doneOpen} onDone={setDoneOpen} activeColumn={columnOf(selectedId)}
          query={query} onQuery={setQuery} searchRef={searchRef} selectedId={selectedId} onSelect={select} names={names} />
      )}
      <section className={pane.pane} data-pane aria-label="Selected">
        <ErrorBoundary resetKey={selectedId} fallback={<EmptyState title="Could not show this item">Open the source to read it.</EmptyState>}>
          {ask ? <AskPane key={ask.id} ask={ask} onBack={back} />
            : item ? (
              <ItemPane item={item} task={task} allItems={items} names={names} orchestrators={data?.orchestrators ?? []} mode={mode} busy={busy}
                onMode={setMode} onDone={() => void toggleDone()} onBack={back} onSelect={id => setSelectedId(id)} rajNames={RAJ} sourceTab={sourceTab} onSourceTab={setSourceTab} />
            ) : <p className={pane.emptyPane}>{data ? 'Nothing selected.' : ''}</p>}
        </ErrorBoundary>
      </section>
    </div>
  );
}
